import { describe, expect, it, vi } from "vitest";
import { renderLinksPage, renderProductsPage, renderTrafficPage, sparkline } from "../src/views/traffic.js";
import { TrafficRepository, type Product, type TrafficSource } from "../worker/traffic/repository.js";

const product: Product = {
  id: "prod_quirky", slug: "quirky", name: "Quirky", url: "https://quirky.gg",
  status: "active", positioning: "", icp: "", locales: "en,yue", assetPath: ""
};

const healthySource: TrafficSource = {
  id: "src_cf", productId: "prod_quirky", kind: "cloudflare_zone", label: "quirky.gg zone",
  config: {}, isActive: true, lastPolledAt: "2026-08-31T09:00:00.000Z", lastError: null
};

const failingSource: TrafficSource = { ...healthySource, id: "src_bad", lastError: "HTTP 503" };

const series = [
  { date: "2026-08-29", value: 100 },
  { date: "2026-08-30", value: null },
  { date: "2026-08-31", value: 300 }
];

describe("sparkline", () => {
  it("renders an SVG", () => {
    expect(sparkline(series)).toContain("<svg");
  });

  it("breaks the line at a gap instead of drawing through it", () => {
    const svg = sparkline(series);
    // Two single-point segments, not one polyline spanning the missing day.
    expect(svg.match(/<polyline/g) ?? []).toHaveLength(0);
    expect(svg).toContain("circle");
  });

  it("draws one connected polyline when there is no gap", () => {
    const svg = sparkline([
      { date: "2026-08-29", value: 100 },
      { date: "2026-08-30", value: 200 },
      { date: "2026-08-31", value: 300 }
    ]);
    expect(svg.match(/<polyline/g) ?? []).toHaveLength(1);
  });

  it("renders an empty-state SVG rather than throwing on no data", () => {
    const svg = sparkline([{ date: "2026-08-31", value: null }]);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("NaN");
  });

  it("does not divide by zero when every value is identical", () => {
    const svg = sparkline([
      { date: "2026-08-30", value: 50 },
      { date: "2026-08-31", value: 50 }
    ]);
    expect(svg).not.toContain("NaN");
  });
});

describe("GET /traffic", () => {
  it("lists deployed apps by name, not the manually-added Products list", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined }); // forces an empty/safe deployed-apps list
    w.db.exec(`INSERT INTO products (id, slug, name, url, status, created_at, updated_at) VALUES ('p1','manualapp','Manual App Not From Cloudflare','https://example.com','active','t','t')`);
    const html = await (await w.get("/traffic")).text();
    expect(html).not.toContain("Manual App Not From Cloudflare");
  });

  it("renders a null-url deployed app (e.g. a Worker) as \"—\" rather than a dangling empty link", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    // Every Worker-kind DeployedApp has url: null (worker/deployed-apps/cloudflare.ts
    // hardcodes it), so this is the common case on /traffic, not an edge case.
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      if (requestUrl.includes("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] }));
      }
      if (requestUrl.includes("/pages/projects")) {
        return new Response(JSON.stringify({ success: true, result: [] }));
      }
      if (requestUrl.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (requestUrl.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${requestUrl}`);
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const w = createTestWorker({ CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acct1" });
      const html = await (await w.get("/traffic")).text();
      expect(html).toContain("my-worker");
      expect(html).toContain('href="#">—</a>');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // C1: a deployed app with no product_id of its own is joined to a products
  // row by hostname, so its real series/sources show up instead of an
  // always-empty "No metrics recorded" card. quirky.gg is the real pairing
  // named in the design doc (Pages project "playorbit" -> quirky.gg).
  it("joins a deployed app to its matching product by hostname and shows real metrics and sources", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      if (requestUrl.includes("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [] }));
      }
      if (requestUrl.includes("/pages/projects")) {
        return new Response(JSON.stringify({
          success: true,
          result: [{
            name: "playorbit",
            domains: ["playorbit.pages.dev", "www.quirky.gg"],
            latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-01T00:00:00Z" }
          }]
        }));
      }
      if (requestUrl.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (requestUrl.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${requestUrl}`);
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const w = createTestWorker({ CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acct1" });
      const today = new Date().toISOString().slice(0, 10);
      // prod_quirky (seeded by migration 0004 with url https://quirky.gg) is the
      // match for playorbit's "www.quirky.gg" domain once "www." is stripped.
      await new TrafficRepository(w.db).upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 42, source: "cloudflare_zone" }]);
      w.db.exec(
        `INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
         VALUES ('src_test', 'prod_quirky', 'cloudflare_zone', 'Quirky zone', '{}', 1, 't', 't')`
      );

      const html = await (await w.get("/traffic")).text();
      expect(html).toContain("playorbit");
      expect(html).toContain("42");
      expect(html).toContain("Quirky zone");
      expect(html).not.toContain("No metrics recorded");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("puts an app with real traffic ahead of one with none, even though the traffic-less app deployed more recently", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const requestUrl = String(input);
      if (requestUrl.includes("/workers/scripts")) {
        return new Response(JSON.stringify({ success: true, result: [] }));
      }
      if (requestUrl.includes("/pages/projects")) {
        return new Response(JSON.stringify({
          success: true,
          result: [
            // Deployed most recently, so it would sort first by deploy time
            // alone - but it has no traffic, so it should not lead the page.
            {
              name: "courtlyapp",
              domains: ["courtlyapp.pages.dev", "courtly.ryanxu.dev"],
              latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-15T00:00:00Z" }
            },
            {
              name: "playorbit",
              domains: ["playorbit.pages.dev", "www.quirky.gg"],
              latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-01T00:00:00Z" }
            }
          ]
        }));
      }
      if (requestUrl.includes("/workers/domains")) return new Response(JSON.stringify({ success: true, result: [] }));
      if (requestUrl.includes("/workers/subdomain")) return new Response(JSON.stringify({ success: true, result: {} }));
      throw new Error(`unexpected fetch: ${requestUrl}`);
    });
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const w = createTestWorker({ CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acct1" });
      const today = new Date().toISOString().slice(0, 10);
      await new TrafficRepository(w.db).upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 42, source: "cloudflare_zone" }]);

      const html = await (await w.get("/traffic")).text();
      expect(html.indexOf("playorbit")).toBeLessThan(html.indexOf("courtlyapp"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // I3: a Cloudflare failure (or missing config) must surface as a visible
  // error, not silently render an empty apps list.
  describe("surfaces a load error instead of an empty apps list", () => {
    it("when CF_API_TOKEN/CF_ACCOUNT_ID are missing", async () => {
      const { createTestWorker } = await import("./helpers/worker.js");
      const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined });
      const html = await (await w.get("/traffic")).text();
      expect(html).toMatch(/couldn.t load|not configured/i);
    });

    it("when listDeployedApps throws", async () => {
      const { createTestWorker } = await import("./helpers/worker.js");
      const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }));
      vi.stubGlobal("fetch", fetchImpl);
      try {
        const w = createTestWorker({ CF_API_TOKEN: "bad", CF_ACCOUNT_ID: "acct1" });
        const html = await (await w.get("/traffic")).text();
        expect(html).toMatch(/couldn.t load/i);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});

describe("renderTrafficPage", () => {
  const base = {
    days: 30,
    defaultTimeZone: "UTC",
    products: [{ product, series: { pageviews: series, plays: [] }, sources: [healthySource] }]
  };

  it("names each product and links to it", () => {
    const html = renderTrafficPage(base);
    expect(html).toContain("Quirky");
    expect(html).toContain("https://quirky.gg");
  });

  it("labels the metric and its owning tier", () => {
    const html = renderTrafficPage(base);
    expect(html).toContain("pageviews");
    expect(html).toMatch(/Cloudflare/i);
  });

  it("marks a gap in the series", () => {
    expect(renderTrafficPage(base)).toMatch(/1 day with no data|gap/i);
  });

  it("shows a failing source's error text instead of a zero chart", () => {
    const html = renderTrafficPage({
      ...base,
      products: [{ product, series: { pageviews: [] }, sources: [failingSource] }]
    });
    expect(html).toContain("HTTP 503");
  });

  it("tells the operator when no product has any source yet", () => {
    const html = renderTrafficPage({ days: 30, defaultTimeZone: "UTC", products: [{ product, series: {}, sources: [] }] });
    expect(html).toMatch(/no traffic source/i);
  });

  it("escapes a hostile product name", () => {
    const hostile = { ...product, name: '<img src=x onerror=alert(1)>' };
    const html = renderTrafficPage({ days: 30, defaultTimeZone: "UTC", products: [{ product: hostile, series: {}, sources: [] }] });
    // The payload must land as inert text: tag delimiters escaped, no live element.
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("escapes a hostile source error", () => {
    const hostileSource: TrafficSource = { ...healthySource, id: "src_hostile", lastError: '<img src=x onerror=alert(1)>' };
    const html = renderTrafficPage({ days: 30, defaultTimeZone: "UTC", products: [{ product, series: {}, sources: [hostileSource] }] });
    // last_error comes from an upstream API response and is untrusted, same as the product name.
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("neutralizes a javascript: product url instead of making it a live link", () => {
    const hostile = { ...product, url: "javascript:alert(1)" };
    const html = renderTrafficPage({ days: 30, defaultTimeZone: "UTC", products: [{ product: hostile, series: {}, sources: [] }] });
    expect(html).toContain('href="#"');
    expect(html).not.toContain("href=\"javascript:");
  });

  it("neutralizes a data: product url instead of making it a live link", () => {
    const hostile = { ...product, url: "data:text/html,<script>alert(1)</script>" };
    const html = renderTrafficPage({ days: 30, defaultTimeZone: "UTC", products: [{ product: hostile, series: {}, sources: [] }] });
    expect(html).toContain('href="#"');
  });

  it("keeps a normal https url as itself in the href", () => {
    const html = renderTrafficPage(base);
    expect(html).toContain('href="https://quirky.gg/"');
  });
});

describe("renderProductsPage", () => {
  it("lists each product with its slug, url, and status", () => {
    const html = renderProductsPage({ products: [product] });
    expect(html).toContain("quirky");
    expect(html).toContain("https://quirky.gg");
    expect(html).toContain("active");
  });

  it("offers a form to add a product", () => {
    const html = renderProductsPage({ products: [] });
    expect(html).toContain('action="/products"');
    expect(html).toContain('name="slug"');
    expect(html).toContain('name="url"');
  });

  it("says so when the registry is empty", () => {
    expect(renderProductsPage({ products: [] })).toMatch(/no product/i);
  });

  it("neutralizes a javascript: product url instead of making it a live link", () => {
    const hostile = { ...product, url: "javascript:alert(1)" };
    const html = renderProductsPage({ products: [hostile] });
    expect(html).toContain('href="#"');
    expect(html).not.toContain('href="javascript:');
  });
});

describe("renderLinksPage", () => {
  const link = {
    id: "l1", code: "mkt_abc123", productId: "prod_quirky", contentRef: "draft:2e39",
    destinationUrl: "https://quirky.gg/apps/cosmic", utmSource: "threads", utmMedium: "social",
    utmCampaign: "orbit", utmContent: "", createdAt: "2026-08-31T00:00:00.000Z", clicks: 7
  };

  it("shows the full short URL a post would carry", () => {
    const html = renderLinksPage({ links: [link], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain("https://flywheel.example/r/mkt_abc123");
  });

  it("shows the click count", () => {
    const html = renderLinksPage({ links: [link], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain("7");
  });

  it("offers a create form scoped to the known products", () => {
    const html = renderLinksPage({ links: [], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain('action="/links"');
    expect(html).toContain('value="prod_quirky"');
  });

  it("says so when no link exists yet", () => {
    expect(renderLinksPage({ links: [], products: [product], appUrl: "https://x" })).toMatch(/no link/i);
  });

  it("neutralizes a javascript: link destinationUrl instead of making it a live link", () => {
    const hostile = { ...link, destinationUrl: "javascript:alert(1)" };
    const html = renderLinksPage({ links: [hostile], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain('href="#"');
    expect(html).not.toContain('href="javascript:');
  });
});
