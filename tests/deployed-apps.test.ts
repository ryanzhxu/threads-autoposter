import { describe, expect, it, vi } from "vitest";
import { listDeployedApps, type FetchLike } from "../worker/deployed-apps/cloudflare.js";
import { renderDeployedAppsPage, renderDeployedAppDetailPage } from "../src/views/deployed-apps.js";

function fakeFetch(bodies: Record<string, unknown>): FetchLike {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/workers/scripts")) return new Response(JSON.stringify(bodies.workers));
    if (url.includes("/pages/projects")) return new Response(JSON.stringify(bodies.pages));
    if (url.includes("/workers/domains")) return new Response(JSON.stringify(bodies.domains ?? { success: true, result: [] }));
    if (url.includes("/workers/subdomain")) return new Response(JSON.stringify(bodies.subdomain ?? { success: true, result: {} }));
    throw new Error(`unexpected fetch: ${url}`);
  }) as unknown as FetchLike;
}

describe("listDeployedApps", () => {
  it("maps Workers scripts and Pages projects into one list, most recently deployed first", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [{ name: "my-pages", domains: ["my-pages.pages.dev", "example.com"], latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-02T00:00:00Z" } }] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps).toHaveLength(2);
    expect(apps.map((a) => a.name)).toEqual(["my-pages", "my-worker"]);
    const worker = apps.find((a) => a.kind === "worker");
    expect(worker).toMatchObject({ name: "my-worker", status: "live", url: null });
    const pages = apps.find((a) => a.kind === "pages");
    expect(pages).toMatchObject({ name: "my-pages", status: "live", url: "https://example.com" });
  });

  it("sorts an app with no deploy timestamp last, instead of ahead of apps that have one", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "never-deployed" }, { id: "older", modified_on: "2026-11-01T00:00:00Z" }] },
      pages: { success: true, result: [{ name: "newest", domains: ["newest.pages.dev"], latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-10T00:00:00Z" } }] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.map((a) => a.name)).toEqual(["newest", "older", "never-deployed"]);
  });

  it("resolves a worker's root API url from a bound Workers Custom Domain", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-api", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [] },
      domains: { success: true, result: [{ hostname: "api.ryanxu.dev", service: "my-api" }] },
      subdomain: { success: true, result: { subdomain: "ryanzhxu" } }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "my-api")?.url).toBe("https://api.ryanxu.dev");
  });

  // Real production bug: a worker with two bound Custom Domains (a public
  // site plus its own "admin." subdomain) had its url silently resolve to
  // whichever the API happened to list last, which was the admin one.
  it("picks the shallower, shorter hostname when a worker has more than one Custom Domain bound", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "farewatch", modified_on: "2026-12-16T00:00:00Z" }] },
      pages: { success: true, result: [] },
      domains: { success: true, result: [
        { hostname: "farewatch.ryanxu.dev", service: "farewatch" },
        { hostname: "admin.farewatch.ryanxu.dev", service: "farewatch" }
      ] },
      subdomain: { success: true, result: { subdomain: "rxlab" } }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "farewatch")?.url).toBe("https://farewatch.ryanxu.dev");
  });

  it("falls back to the workers.dev url when a worker has no custom domain bound", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [] },
      domains: { success: true, result: [] },
      subdomain: { success: true, result: { subdomain: "ryanzhxu" } }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "my-worker")?.url).toBe("https://my-worker.ryanzhxu.workers.dev");
  });

  it("leaves a worker's url null when neither a custom domain nor a workers.dev subdomain is found", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [] },
      domains: { success: false },
      subdomain: { success: false }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "my-worker")?.url).toBeNull();
  });

  it("maps a Pages project still building to status building, and a failed one to failed", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [] },
      pages: { success: true, result: [
        { name: "p1", domains: ["p1.pages.dev"], latest_deployment: { latest_stage: { status: "building" } } },
        { name: "p2", domains: ["p2.pages.dev"], latest_deployment: { latest_stage: { status: "failure" } } }
      ] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "p1")?.status).toBe("building");
    expect(apps.find((a) => a.name === "p2")?.status).toBe("failed");
  });

  it("throws on a Cloudflare error response, rather than returning an empty list", async () => {
    const fetchImpl = fakeFetch({ workers: { success: false, errors: [{ message: "bad token" }] }, pages: { success: true, result: [] } });
    await expect(listDeployedApps({ accountId: "acct1", apiToken: "bad", fetchImpl })).rejects.toThrow(/bad token/);
  });
});

describe("Deployed Apps views", () => {
  it("shows a load-error state distinctly from an empty list", () => {
    const errorHtml = renderDeployedAppsPage({ groups: [], ungrouped: [], loadError: "Cloudflare request failed: bad token", defaultTimeZone: "UTC" });
    expect(errorHtml).toMatch(/couldn.t load|failed/i);
    const emptyHtml = renderDeployedAppsPage({ groups: [], ungrouped: [], defaultTimeZone: "UTC" });
    expect(emptyHtml).not.toMatch(/couldn.t load|failed/i);
  });

  it("renders a project card per group: name, worst status, a Visit button to the product's own url, and a row per resource", () => {
    const html = renderDeployedAppsPage({
      groups: [{
        product: { id: "prod_courtly", name: "Courtly", url: "https://courtly.ryanxu.dev" },
        apps: [
          { id: "pages:courtlyapp", name: "courtlyapp", kind: "pages", url: "https://courtly.ryanxu.dev", status: "live", lastDeployAt: null },
          { id: "worker:courtly-api", name: "courtly-api", kind: "worker", url: null, status: "live", lastDeployAt: null }
        ]
      }],
      ungrouped: [],
      defaultTimeZone: "UTC"
    });
    expect(html).toContain("<strong>Courtly</strong>");
    expect(html).toContain('<a class="button" href="https://courtly.ryanxu.dev/" target="_blank" rel="noreferrer">Visit Courtly ↗</a>');
    expect(html).toContain("Pages · courtly.ryanxu.dev");
    expect(html).toContain("Worker · courtly-api");
  });

  it("does not label a Worker's resource row as an API - it's an unverified assumption, not a fact", () => {
    const html = renderDeployedAppsPage({
      groups: [{
        product: { id: "prod_courtly", name: "Courtly", url: "https://courtly.ryanxu.dev" },
        apps: [{ id: "worker:courtly-api", name: "courtly-api", kind: "worker", url: null, status: "live", lastDeployAt: null }]
      }],
      ungrouped: [],
      defaultTimeZone: "UTC"
    });
    expect(html).not.toMatch(/\bAPI\b/);
    expect(html).toContain("Worker · courtly-api");
  });

  it("shows the worst status among a project's resources, not just the first one", () => {
    const html = renderDeployedAppsPage({
      groups: [{
        product: { id: "prod_courtly", name: "Courtly", url: "https://courtly.ryanxu.dev" },
        apps: [
          { id: "pages:courtlyapp", name: "courtlyapp", kind: "pages", url: "https://courtly.ryanxu.dev", status: "live", lastDeployAt: null },
          { id: "worker:courtly-api", name: "courtly-api", kind: "worker", url: null, status: "failed", lastDeployAt: null }
        ]
      }],
      ungrouped: [],
      defaultTimeZone: "UTC"
    });
    expect(html).toContain('<span class="pill error">failed</span>');
    expect(html).not.toContain('<span class="pill success">live</span>');
  });

  it("surfaces an app with no matching product separately, with a path to register it rather than a guessed group", () => {
    const html = renderDeployedAppsPage({
      groups: [{
        product: { id: "prod_courtly", name: "Courtly", url: "https://courtly.ryanxu.dev" },
        apps: [{ id: "pages:courtlyapp", name: "courtlyapp", kind: "pages", url: "https://courtly.ryanxu.dev", status: "live", lastDeployAt: null }]
      }],
      ungrouped: [{ id: "worker:threads-autoposter", name: "threads-autoposter", kind: "worker", url: null, status: "live", lastDeployAt: null }],
      defaultTimeZone: "UTC"
    });
    const ungroupedSection = html.slice(html.indexOf("Not yet linked to a project"));
    expect(ungroupedSection).toContain("threads-autoposter");
    expect(ungroupedSection).toContain("No product registered for this hostname yet");
    expect(ungroupedSection).toContain('<a class="button secondary" href="/products">Register as a project</a>');
    expect(html.slice(0, html.indexOf("Not yet linked to a project"))).not.toContain("threads-autoposter");
  });

  it("formats each resource row's deploy time in the app's configured local time zone, not UTC", () => {
    const group = {
      product: { id: "prod_courtly", name: "Courtly", url: "https://courtly.ryanxu.dev" },
      apps: [{ id: "pages:courtlyapp", name: "courtlyapp", kind: "pages" as const, url: "https://courtly.ryanxu.dev", status: "live" as const, lastDeployAt: "2025-12-18T20:00:00Z" }]
    };
    const utcHtml = renderDeployedAppsPage({ groups: [group], ungrouped: [], defaultTimeZone: "UTC" });
    const localHtml = renderDeployedAppsPage({ groups: [group], ungrouped: [], defaultTimeZone: "America/Vancouver" });
    expect(utcHtml).toContain("2025-12-18 20:00");
    expect(localHtml).toContain("2025-12-18 12:00");
    expect(localHtml).not.toContain("2025-12-18 20:00");
  });

  it("detail page renders the app's fields", () => {
    const html = renderDeployedAppDetailPage({ app: { id: "pages:playorbit", name: "playorbit", kind: "pages", url: "https://quirky.gg", status: "live", lastDeployAt: "2026-12-18T00:00:00Z" }, defaultTimeZone: "UTC" });
    expect(html).toContain("playorbit");
    expect(html).toContain("quirky.gg");
  });
});

describe("listDeployedApps Cloudflare request shape", () => {
  it("never sends per_page to the Pages Projects endpoint (it 400s on that param), but does send it to Workers Scripts", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: FetchLike = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("/workers/scripts")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/pages/projects")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as FetchLike;

    await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });

    const pagesUrl = requestedUrls.find((u) => u.includes("/pages/projects"));
    const workersUrl = requestedUrls.find((u) => u.includes("/workers/scripts"));
    expect(pagesUrl).not.toContain("per_page");
    expect(workersUrl).toContain("per_page=100");
  });

  // Real production complaint: the deployed-apps detail page took ~2s to
  // load because this function made its four Cloudflare calls one after
  // another. Simulating a delay per endpoint and asserting the total time
  // stays close to one delay (not the sum of four) catches a regression
  // back to sequential awaits that a request-order assertion wouldn't.
  it("fetches all four Cloudflare endpoints concurrently, not one after another", async () => {
    const DELAY_MS = 50;
    const fetchImpl: FetchLike = vi.fn(async (input: RequestInfo | URL) => {
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
      const url = String(input);
      if (url.includes("/workers/scripts")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/pages/projects")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (url.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as FetchLike;

    const start = Date.now();
    await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    const elapsed = Date.now() - start;

    // Sequential would take ~4x DELAY_MS; concurrent stays close to 1x.
    expect(elapsed).toBeLessThan(DELAY_MS * 3);
  });
});

describe("Deployed Apps routes", () => {
  it("GET /deployed-apps renders a load-error state when Cloudflare env vars are missing", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined });
    const html = await (await w.get("/deployed-apps")).text();
    expect(html).toMatch(/couldn.t load|not configured/i);
  });

  it("GET /deployed-apps/:id 404s for an unknown id", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined });
    expect((await w.get("/deployed-apps/worker:nope")).status).toBe(404);
  });

  // courtly.ryanxu.dev is the real pairing named in migration 0011
  // (prod_courtly). A Pages project whose domain matches a registered
  // product's hostname groups under that project by hostname, same as
  // /traffic already does - not by Cloudflare resource kind.
  it("groups a deployed app under its matching registered product, and leaves an unmatched one ungrouped", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      if (requestUrl.includes("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [{ id: "threads-autoposter", modified_on: "2026-12-01T00:00:00Z" }] }));
      }
      if (requestUrl.includes("/pages/projects")) {
        return new Response(JSON.stringify({
          success: true,
          result: [{ name: "courtlyapp", domains: ["courtlyapp.pages.dev", "courtly.ryanxu.dev"], latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-02T00:00:00Z" } }]
        }));
      }
      if (requestUrl.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (requestUrl.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${requestUrl}`);
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const { createTestWorker } = await import("./helpers/worker.js");
      const w = createTestWorker({ CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acct1" });
      const html = await (await w.get("/deployed-apps")).text();
      expect(html).toContain("<strong>Courtly</strong>");
      expect(html).toContain("Pages · courtly.ryanxu.dev");
      const ungroupedSection = html.slice(html.indexOf("Not yet linked to a project"));
      expect(ungroupedSection).toContain("threads-autoposter");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Real production case: FinanceWeb's API (finance-api) lives on
  // api.stock.ryanxu.dev, a subdomain of the Pages frontend's own
  // stock.ryanxu.dev - the two are one project, not two, so an exact
  // hostname match alone would wrongly leave the API ungrouped.
  it("groups a worker whose hostname is a subdomain of a registered product's hostname under that same project", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      if (requestUrl.includes("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [{ id: "widgets-api", modified_on: "2026-12-01T00:00:00Z" }] }));
      }
      if (requestUrl.includes("/pages/projects")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (requestUrl.includes("/workers/domains")) {
        return new Response(JSON.stringify({ success: true, result: [{ hostname: "api.widgets.example.com", service: "widgets-api" }] }));
      }
      if (requestUrl.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${requestUrl}`);
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const { createTestWorker } = await import("./helpers/worker.js");
      const w = createTestWorker({ CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acct1" });
      w.db.exec(
        `INSERT INTO products (id, slug, name, url, status, created_at, updated_at) VALUES ('prod_widgets','widgets','Widgets','https://widgets.example.com','active','t','t')`
      );
      const html = await (await w.get("/deployed-apps")).text();
      expect(html).toContain("<strong>Widgets</strong>");
      expect(html).toContain("Worker · api.widgets.example.com");
      expect(html).not.toContain("Not yet linked to a project");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
