import { describe, expect, it } from "vitest";
import { LinkRepository } from "../worker/links.js";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { createTestWorker } from "./helpers/worker.js";

const GET_PAGE_ROUTES = ["/", "/traffic", "/products", "/links", "/drafts", "/schedules", "/history", "/settings", "/healthz"];

describe("GET page routes", () => {
  for (const path of GET_PAGE_ROUTES) {
    it(`returns 200 for ${path}`, async () => {
      const worker = createTestWorker();
      const response = await worker.get(path);
      expect(response.status).toBe(200);
    });
  }
});

// The invariant the whole traffic phase protects: a metric that was never
// collected must never look the same as a metric that came back zero. Both
// cases route through the same dashboard stat, so each gets its own worker
// instance to isolate what "no data at all" looks like from what "collected
// a real zero" looks like.
describe("GET / — null is not zero", () => {
  it("shows a real zero when a pageviews row exists with value 0", async () => {
    const worker = createTestWorker();
    const traffic = new TrafficRepository(worker.db);
    const today = new Date().toISOString().slice(0, 10);
    await traffic.upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 0, source: "cloudflare_zone" }]);

    const html = await (await worker.get("/")).text();
    const stat = /Pageviews, 7 days<\/h2>\s*<p class="stat">([^<]*)<\/p>/.exec(html)?.[1];

    expect(stat).toBe("0");
    expect(html).not.toContain("No data");
  });

  it('shows "No data" when there are no pageviews rows at all', async () => {
    const worker = createTestWorker();
    // No traffic_daily rows written at all — the seeded product has none.

    const html = await (await worker.get("/")).text();
    const stat = /Pageviews, 7 days<\/h2>\s*<p class="stat">([^<]*)<\/p>/.exec(html)?.[1];

    expect(stat).toBe("No data");
  });
});

describe("POST /products", () => {
  it("returns 302 (not 500) on a duplicate slug, with a flash naming the slug, and keeps exactly one row", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/products", { slug: "quirky", name: "Duplicate Quirky", url: "https://quirky.gg" });

    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    expect(location).toContain("/products?flash=");
    expect(decodeURIComponent(location)).toContain("quirky");

    const rows = await worker.db.prepare("SELECT COUNT(*) AS c FROM products WHERE slug = 'quirky'").first<{ c: number }>();
    expect(rows?.c).toBe(1);
  });

  it("rejects an unparseable url with a flash and inserts no row", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/products", { slug: "newproduct1", name: "New Product", url: "not a url" });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct1")).toBeNull();
  });

  it("rejects a javascript: url with a flash and inserts no row", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/products", { slug: "newproduct2", name: "New Product", url: "javascript:alert(1)" });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct2")).toBeNull();
  });

  it("inserts the row for a valid product", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/products", { slug: "newproduct3", name: "New Product", url: "https://example.com" });

    expect(response.status).toBe(302);
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct3")).not.toBeNull();
  });
});

describe("POST /links", () => {
  it("inserts a row for a valid link", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    expect(response.status).toBe(302);
    const links = await new LinkRepository(worker.db).listLinks();
    expect(links).toHaveLength(1);
  });

  it("rejects a javascript: destination with a flash and inserts no row", async () => {
    const worker = createTestWorker();
    const response = await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "javascript:alert(1)",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new LinkRepository(worker.db).listLinks()).toHaveLength(0);
  });
});

describe("GET /r/:code — short-link redirect through app.fetch", () => {
  it("redirects a seeded code with utm_content in the Location", async () => {
    const worker = createTestWorker();
    const link = await new LinkRepository(worker.db).createLink({
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    const response = await worker.get(`/r/${link.code}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(`utm_content=${link.code}`);
  });

  it("returns 404 for an unknown code", async () => {
    const worker = createTestWorker();
    const response = await worker.get("/r/mkt_nope99");
    expect(response.status).toBe(404);
  });
});

// The load-bearing guarantee of this whole phase: nothing reachable through
// the worker's HTTP surface may enqueue a publish job. If this ever fails,
// a route somewhere started a publish path that phase 1 was required not to add.
describe("draft-only safety: no route ever reaches the publish queue", () => {
  it("leaves queueSends empty after every GET page route and every POST route this harness exercises", async () => {
    const worker = createTestWorker();
    const traffic = new TrafficRepository(worker.db);
    const linkRepo = new LinkRepository(worker.db);

    for (const path of GET_PAGE_ROUTES) {
      await worker.get(path);
    }

    await worker.postForm("/products", { slug: "quirky", name: "Dup", url: "https://quirky.gg" });
    await worker.postForm("/products", { slug: "safety-product", name: "Safety Product", url: "https://example.com" });
    await worker.postForm("/products", { slug: "safety-bad-url", name: "Bad", url: "not a url" });
    await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });
    await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "javascript:alert(1)",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    const link = await linkRepo.createLink({ productId: "prod_quirky", destinationUrl: "https://quirky.gg/apps/fire" });
    await worker.get(`/r/${link.code}`);
    await worker.get("/r/mkt_nope99");

    // touch traffic so the dashboard/traffic pages have real rows to render too
    const today = new Date().toISOString().slice(0, 10);
    await traffic.upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 0, source: "cloudflare_zone" }]);
    await worker.get("/");
    await worker.get("/traffic");

    expect(worker.queueSends).toEqual([]);
  });
});
