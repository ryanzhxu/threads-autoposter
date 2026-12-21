export type FetchLike = typeof fetch;

export interface DeployedApp {
  id: string;
  name: string;
  kind: "worker" | "pages";
  url: string | null;
  status: "live" | "building" | "failed";
  lastDeployAt: string | null;
}

const BASE = "https://api.cloudflare.com/client/v4";

interface WorkerScript {
  id: string;
  modified_on?: string;
}

interface PagesProject {
  name: string;
  domains?: string[];
  latest_deployment?: {
    latest_stage?: { status?: string };
    modified_on?: string;
  };
}

interface CloudflareListResponse<T> {
  success: boolean;
  result?: T[] | null;
  errors?: Array<{ message?: string }> | null;
}

interface WorkersSubdomainResponse {
  success: boolean;
  result?: { subdomain?: string } | null;
}

interface WorkersCustomDomain {
  hostname: string;
  service: string;
}

async function fetchList<T>(url: string, apiToken: string, fetchImpl?: FetchLike): Promise<T[]> {
  const doFetch = fetchImpl ?? fetch;
  const response = await doFetch(url, { headers: { Authorization: `Bearer ${apiToken}` } });
  if (!response.ok) {
    throw new Error(`Cloudflare request to ${url} returned HTTP ${response.status}`);
  }
  const payload = (await response.json()) as CloudflareListResponse<T>;
  // success:false still arrives with HTTP 200 (same shape as the GraphQL error case in
  // traffic/cloudflare.ts). Throwing here is what stops a bad token from looking like
  // zero deployed apps.
  if (!payload.success) {
    throw new Error(`Cloudflare request to ${url} failed: ${(payload.errors ?? []).map((e) => e.message).join("; ")}`);
  }
  return payload.result ?? [];
}

// Best-effort: a Worker's "root API URL" isn't in the Scripts list at all, so
// it's resolved from two separate account-wide Cloudflare endpoints (Workers
// Custom Domains, and the account's workers.dev subdomain), fetched once and
// reused for every script rather than per-script. Neither call is
// load-bearing for the page - the token may lack scope for them - so a
// failure here degrades to "no URL" for the affected workers rather than
// failing the whole apps list.
// A single script can have more than one Custom Domain bound (e.g. a public
// site plus its own admin subdomain) - collecting all of them per script,
// rather than keeping only the last one seen, is what lets listDeployedApps
// pick the right one to show instead of silently landing on whichever
// happened to come back last from the API.
function pickPrimaryHostname(hostnames: string[]): string {
  return [...hostnames].sort((a, b) => {
    const depthDiff = a.split(".").length - b.split(".").length;
    return depthDiff !== 0 ? depthDiff : a.length - b.length;
  })[0];
}

async function fetchWorkerUrlLookup(accountBase: string, apiToken: string, fetchImpl?: FetchLike): Promise<{ customDomainByScript: Map<string, string[]>; workersDevSubdomain: string | null }> {
  const doFetch = fetchImpl ?? fetch;
  const headers = { Authorization: `Bearer ${apiToken}` };
  const customDomainByScript = new Map<string, string[]>();
  let workersDevSubdomain: string | null = null;

  try {
    const domainsRes = await doFetch(`${accountBase}/workers/domains`, { headers });
    if (domainsRes.ok) {
      const payload = (await domainsRes.json()) as CloudflareListResponse<WorkersCustomDomain>;
      if (payload.success) {
        for (const domain of payload.result ?? []) {
          const existing = customDomainByScript.get(domain.service);
          if (existing) existing.push(domain.hostname);
          else customDomainByScript.set(domain.service, [domain.hostname]);
        }
      }
    }
  } catch {
    // leave customDomainByScript empty
  }

  try {
    const subdomainRes = await doFetch(`${accountBase}/workers/subdomain`, { headers });
    if (subdomainRes.ok) {
      const payload = (await subdomainRes.json()) as WorkersSubdomainResponse;
      if (payload.success && payload.result?.subdomain) workersDevSubdomain = payload.result.subdomain;
    }
  } catch {
    // leave workersDevSubdomain null
  }

  return { customDomainByScript, workersDevSubdomain };
}

export async function listDeployedApps(options: {
  accountId: string;
  apiToken: string;
  fetchImpl?: FetchLike;
}): Promise<DeployedApp[]> {
  const accountBase = `${BASE}/accounts/${options.accountId}`;

  // per_page=100 is cheap insurance against silently missing apps once the
  // account grows past one page; full pagination (looping through pages) is
  // out of scope at the current account size (4 Pages projects).
  //
  // The Pages Projects endpoint does NOT accept per_page at all - passing it
  // returns HTTP 400 "Invalid list options" (Cloudflare error 8000024),
  // confirmed against the live API. It always returns up to 10 projects per
  // page with no way to raise that via query param; looping with `page` is
  // the only way to see more than 10, which is explicitly out of scope here.
  const workers = await fetchList<WorkerScript>(`${accountBase}/workers/scripts?per_page=100`, options.apiToken, options.fetchImpl);
  const pages = await fetchList<PagesProject>(`${accountBase}/pages/projects`, options.apiToken, options.fetchImpl);
  const { customDomainByScript, workersDevSubdomain } = await fetchWorkerUrlLookup(accountBase, options.apiToken, options.fetchImpl);

  const workerApps: DeployedApp[] = workers.map((w) => {
    const customDomains = customDomainByScript.get(w.id);
    const customDomain = customDomains ? pickPrimaryHostname(customDomains) : undefined;
    const workersDevUrl = workersDevSubdomain ? `https://${w.id}.${workersDevSubdomain}.workers.dev` : null;
    return {
      id: `worker:${w.id}`,
      name: w.id,
      kind: "worker",
      url: customDomain ? `https://${customDomain}` : workersDevUrl,
      status: "live",
      lastDeployAt: w.modified_on ?? null
    };
  });

  const pagesApps: DeployedApp[] = pages.map((p) => {
    // Prefer a custom domain over the default *.pages.dev one, since that is
    // the address people actually visit; fall back to whatever domain exists.
    const domain = (p.domains ?? []).find((d) => !d.endsWith(".pages.dev")) ?? p.domains?.[0];
    const stageStatus = p.latest_deployment?.latest_stage?.status;
    const status: DeployedApp["status"] =
      stageStatus === "success" ? "live" : stageStatus === "failure" ? "failed" : "building";
    return {
      id: `pages:${p.name}`,
      name: p.name,
      kind: "pages",
      url: domain ? `https://${domain}` : null,
      status,
      lastDeployAt: p.latest_deployment?.modified_on ?? null
    };
  });

  // Most recently deployed first; an app with no deploy timestamp sorts last
  // rather than floating to the top ahead of apps that actually shipped something.
  return [...workerApps, ...pagesApps].sort((a, b) => {
    if (a.lastDeployAt === null && b.lastDeployAt === null) return 0;
    if (a.lastDeployAt === null) return 1;
    if (b.lastDeployAt === null) return -1;
    return b.lastDeployAt.localeCompare(a.lastDeployAt);
  });
}
