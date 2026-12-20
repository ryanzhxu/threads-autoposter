import { describe, expect, it, vi } from "vitest";
import { listDeployedApps, type FetchLike } from "../worker/deployed-apps/cloudflare.js";
import { renderDeployedAppsPage, renderDeployedAppDetailPage } from "../src/views/deployed-apps.js";

function fakeFetch(bodies: Record<string, unknown>): FetchLike {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/workers/scripts")) return new Response(JSON.stringify(bodies.workers));
    if (url.includes("/pages/projects")) return new Response(JSON.stringify(bodies.pages));
    throw new Error(`unexpected fetch: ${url}`);
  }) as unknown as FetchLike;
}

describe("listDeployedApps", () => {
  it("maps Workers scripts and Pages projects into one sorted list", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [{ name: "my-pages", domains: ["my-pages.pages.dev", "example.com"], latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-02T00:00:00Z" } }] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps).toHaveLength(2);
    const worker = apps.find((a) => a.kind === "worker");
    expect(worker).toMatchObject({ name: "my-worker", status: "live", url: null });
    const pages = apps.find((a) => a.kind === "pages");
    expect(pages).toMatchObject({ name: "my-pages", status: "live", url: "https://example.com" });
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
    const errorHtml = renderDeployedAppsPage({ apps: [], loadError: "Cloudflare request failed: bad token" });
    expect(errorHtml).toMatch(/couldn.t load|failed/i);
    const emptyHtml = renderDeployedAppsPage({ apps: [] });
    expect(emptyHtml).not.toMatch(/couldn.t load|failed/i);
  });

  it("lists each app with its source and status", () => {
    const html = renderDeployedAppsPage({ apps: [{ id: "worker:my-worker", name: "my-worker", kind: "worker", url: null, status: "live", lastDeployAt: null }] });
    expect(html).toContain("my-worker");
    expect(html).toMatch(/Cloudflare Worker/);
  });

  it("detail page renders the app's fields", () => {
    const html = renderDeployedAppDetailPage({ app: { id: "pages:playorbit", name: "playorbit", kind: "pages", url: "https://quirky.gg", status: "live", lastDeployAt: "2026-12-18T00:00:00Z" } });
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
      throw new Error(`unexpected fetch: ${url}`);
    }) as unknown as FetchLike;

    await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });

    const pagesUrl = requestedUrls.find((u) => u.includes("/pages/projects"));
    const workersUrl = requestedUrls.find((u) => u.includes("/workers/scripts"));
    expect(pagesUrl).not.toContain("per_page");
    expect(workersUrl).toContain("per_page=100");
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
});
