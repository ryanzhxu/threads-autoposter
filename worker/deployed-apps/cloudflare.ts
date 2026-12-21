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

  const workerApps: DeployedApp[] = workers.map((w) => ({
    id: `worker:${w.id}`,
    name: w.id,
    kind: "worker",
    url: null,
    status: "live",
    lastDeployAt: w.modified_on ?? null
  }));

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
