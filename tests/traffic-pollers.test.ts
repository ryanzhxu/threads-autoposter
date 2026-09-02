import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fetchAppEndpointDaily } from "../worker/traffic/app-endpoint.js";
import { fetchCloudflareDaily } from "../worker/traffic/cloudflare.js";

const FIXTURES = join(import.meta.dirname, "helpers", "fixtures");
const readFixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));

function respondWith(payload: unknown, status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } })
  ) as unknown as typeof fetch;
}

describe("Cloudflare zone poller", () => {
  const options = {
    zoneTag: "zone-abc",
    apiToken: "token-123",
    since: "2026-08-30",
    until: "2026-08-31"
  };

  it("maps the recorded response onto Cloudflare-owned metrics only", async () => {
    const points = await fetchCloudflareDaily({
      ...options,
      fetchImpl: respondWith(readFixture("cloudflare-analytics.json"))
    });

    expect(points).toContainEqual({ date: "2026-08-31", metric: "pageviews", value: 508, source: "cloudflare_zone" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "unique_visitors", value: 291, source: "cloudflare_zone" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "requests", value: 1902, source: "cloudflare_zone" });
    expect(points.every((p) => p.source === "cloudflare_zone")).toBe(true);
    expect(points.some((p) => p.metric === "signups")).toBe(false);
  });

  it("sends the bearer token and the zone tag", async () => {
    const fetchImpl = respondWith(readFixture("cloudflare-analytics.json"));
    await fetchCloudflareDaily({ ...options, fetchImpl });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
    expect(JSON.parse(init.body as string).variables.zoneTag).toBe("zone-abc");
  });

  it("throws on a GraphQL error rather than returning an empty series", async () => {
    const payload = { data: null, errors: [{ message: "zone not found" }] };
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith(payload) })
    ).rejects.toThrow(/zone not found/);
  });

  it("throws on a non-200 response", async () => {
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith({}, 503) })
    ).rejects.toThrow(/503/);
  });

  it("throws when the zone is missing from the payload, instead of reporting zero", async () => {
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith({ data: { viewer: { zones: [] } } }) })
    ).rejects.toThrow(/no zone/i);
  });
});

describe("app endpoint poller", () => {
  const options = { statsUrl: "https://quirky.gg/_marketing/stats", token: "app-token", since: "2026-08-30" };

  it("maps metrics onto app-owned metrics only", async () => {
    const { points } = await fetchAppEndpointDaily({
      ...options,
      fetchImpl: respondWith(readFixture("marketing-stats.json"))
    });

    expect(points).toContainEqual({ date: "2026-08-31", metric: "signups", value: 12, source: "app_endpoint" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "plays", value: 340, source: "app_endpoint" });
    expect(points.every((p) => p.source === "app_endpoint")).toBe(true);
  });

  it("flattens by_attribution into rows keyed by short-link code", async () => {
    const { byAttribution } = await fetchAppEndpointDaily({
      ...options,
      fetchImpl: respondWith(readFixture("marketing-stats.json"))
    });

    expect(byAttribution).toContainEqual({ date: "2026-08-31", code: "mkt_a1b2c3", metric: "signups", value: 3 });
    expect(byAttribution).toContainEqual({ date: "2026-08-31", code: "mkt_d4e5f6", metric: "signups", value: 1 });
    expect(byAttribution).toContainEqual({ date: "2026-08-30", code: "mkt_a1b2c3", metric: "signups", value: 2 });
  });

  it("sends the bearer token and the since parameter", async () => {
    const fetchImpl = respondWith(readFixture("marketing-stats.json"));
    await fetchAppEndpointDaily({ ...options, fetchImpl });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://quirky.gg/_marketing/stats?since=2026-08-30");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer app-token");
  });

  it("drops a metric the app tier does not own, and keeps the rest", async () => {
    const payload = {
      product: "quirky",
      days: [{ date: "2026-08-31", metrics: { plays: 5, pageviews: 999 }, by_attribution: {} }]
    };
    const { points } = await fetchAppEndpointDaily({ ...options, fetchImpl: respondWith(payload) });

    expect(points.map((p) => p.metric)).toEqual(["plays"]);
  });

  it("throws on a non-200 response", async () => {
    await expect(
      fetchAppEndpointDaily({ ...options, fetchImpl: respondWith({}, 401) })
    ).rejects.toThrow(/401/);
  });

  it("throws when days is missing, instead of reporting an empty day", async () => {
    await expect(
      fetchAppEndpointDaily({ ...options, fetchImpl: respondWith({ product: "quirky" }) })
    ).rejects.toThrow(/days/);
  });

  it("skips a non-numeric metric value rather than writing NaN", async () => {
    const payload = {
      product: "quirky",
      days: [{ date: "2026-08-31", metrics: { plays: "many", signups: 3 }, by_attribution: {} }]
    };
    const { points } = await fetchAppEndpointDaily({ ...options, fetchImpl: respondWith(payload) });
    expect(points).toEqual([{ date: "2026-08-31", metric: "signups", value: 3, source: "app_endpoint" }]);
  });
});
