import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { pollAllTrafficSources, shouldPollNow } from "../worker/traffic/poll.js";
import type { Env } from "../worker/types.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";

let db: TestD1;
let repo: TrafficRepository;

const env = { CF_API_TOKEN: "cf-token", QUIRKY_STATS_TOKEN: "app-token" } as unknown as Env;
const NOW = new Date("2026-08-31T10:00:00.000Z");

function addSource(id: string, kind: string, config: string) {
  db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
           VALUES ('${id}','prod_quirky','${kind}','${id}','${config}',1,'t','t')`);
}

const cfPayload = {
  data: { viewer: { zones: [{ httpRequests1dGroups: [
    { dimensions: { date: "2026-08-31" }, sum: { pageViews: 508, requests: 1902 }, uniq: { uniques: 291 } }
  ] }] } }
};
const appPayload = {
  product: "quirky",
  days: [{ date: "2026-08-31", metrics: { plays: 340, signups: 12 }, by_attribution: {} }]
};

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  repo = new TrafficRepository(db);
});

describe("shouldPollNow", () => {
  it("polls a source that has never been polled", () => {
    expect(shouldPollNow(null, NOW)).toBe(true);
  });
  it("polls a source last polled over an hour ago", () => {
    expect(shouldPollNow("2026-08-31T08:30:00.000Z", NOW)).toBe(true);
  });
  it("skips a source polled within the hour", () => {
    expect(shouldPollNow("2026-08-31T09:30:00.000Z", NOW)).toBe(false);
  });
  it("polls a source with an unparseable last_polled_at, rather than wedging forever", () => {
    expect(shouldPollNow("not-a-date", NOW)).toBe(true);
  });
});

describe("pollAllTrafficSources", () => {
  it("writes points from both tiers and reports success", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}');

    const fetchImpl = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.includes("cloudflare") ? cfPayload : appPayload), { status: 200 })
    ) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary).toEqual({ polled: 2, succeeded: 2, failed: 0, pointsWritten: 5 });
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual([
      "pageviews", "plays", "requests", "signups", "unique_visitors"
    ]);
  });

  it("re-fetches today and yesterday, so late data corrects itself", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(cfPayload), { status: 200 })) as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    const body = JSON.parse((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.variables.since).toBe("2026-08-30");
    expect(body.variables.until).toBe("2026-08-31");
  });

  it("keeps polling the remaining sources after one fails", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}');

    const fetchImpl = vi.fn(async (url: string) =>
      url.includes("cloudflare")
        ? new Response("boom", { status: 503 })
        : new Response(JSON.stringify(appPayload), { status: 200 })
    ) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(1);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual(["plays", "signups"]);
  });

  // listActiveSources orders by (product_id, kind), so "app_endpoint" sorts
  // before "cloudflare_zone" and is processed FIRST. A catch wrapped around the
  // whole loop instead of each source would let an earlier failure abort the
  // later, otherwise-healthy source too. Failing the first-processed source
  // here, and asserting the second still succeeds, is what actually exercises
  // per-source isolation.
  it("keeps polling a later source after the earlier-processed one fails", async () => {
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}');
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');

    const fetchImpl = vi.fn(async (url: string) =>
      url.includes("cloudflare")
        ? new Response(JSON.stringify(cfPayload), { status: 200 })
        : new Response("boom", { status: 503 })
    ) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(1);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual(["pageviews", "requests", "unique_visitors"]);
    const cfSource = (await repo.listActiveSources()).find((s) => s.id === "src_cf");
    expect(cfSource?.lastPolledAt).toBe(NOW.toISOString());
  });

  it("records the error on the failing source and writes no zero rows for it", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 503 })) as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    const source = (await repo.listActiveSources()).find((s) => s.id === "src_cf");
    expect(source?.lastError).toMatch(/503/);
    expect(await repo.listDaily("prod_quirky", "2026-08-01")).toEqual([]);
  });

  it("isolates one hostname's traffic with one query per day, for a zone shared by several subdomains", async () => {
    addSource("src_cf_host", "cloudflare_zone", '{"zoneTag":"zone-ryanxu","hostname":"personality.ryanxu.dev"}');

    // httpRequestsAdaptiveGroups has no pageViews/uniq block (confirmed against
    // Cloudflare's own GraphQL schema) - just a top-level `count` and `sum.visits`.
    const hostPayload = (count: number) => ({
      data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [{ count, sum: { visits: Math.floor(count / 2) } }] }] } }
    });

    const calls: Array<{ start: string; end: string }> = [];
    const fetchImpl = vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      calls.push({ start: body.variables.start, end: body.variables.end });
      const day = body.variables.start.slice(0, 10);
      return new Response(JSON.stringify(hostPayload(day === "2026-08-30" ? 40 : 60)), { status: 200 });
    }) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary).toEqual({ polled: 1, succeeded: 1, failed: 0, pointsWritten: 4 });
    // One query per calendar day in [since, until], not one range query.
    expect(calls).toEqual([
      { start: "2026-08-30T00:00:00.000Z", end: "2026-08-31T00:00:00.000Z" },
      { start: "2026-08-31T00:00:00.000Z", end: "2026-09-01T00:00:00.000Z" }
    ]);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    const requests = rows.filter((r) => r.metric === "requests").sort((a, b) => a.date.localeCompare(b.date));
    const uniqueVisitors = rows.filter((r) => r.metric === "unique_visitors").sort((a, b) => a.date.localeCompare(b.date));
    expect(requests.map((r) => r.value)).toEqual([40, 60]);
    expect(uniqueVisitors.map((r) => r.value)).toEqual([20, 30]);
    expect(rows.some((r) => r.metric === "pageviews")).toBe(false);
  });

  it("skips a source that was polled within the hour", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    await repo.recordSourceSuccess("src_cf", "2026-08-31T09:30:00.000Z");

    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary.polled).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails a Cloudflare source with a clear error when the API token is unset", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env: {} as Env, now: NOW, fetchImpl });

    const source = (await repo.listActiveSources())[0];
    expect(source.lastError).toMatch(/CF_API_TOKEN/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails an app source with a clear error when its token variable is unset", async () => {
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"MISSING_VAR"}');
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect((await repo.listActiveSources())[0].lastError).toMatch(/MISSING_VAR/);
  });

  it("fails an app source whose tokenVar names a non-string binding, rather than sending it as the token", async () => {
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"DB"}');
    // DB is a real Env field, but it is bound to the D1Database object, not a
    // string. tokenVar can name any Env field, so the lookup must reject a
    // non-string hit rather than coercing it into an Authorization header.
    const envWithDbBinding = { ...env, DB: db } as unknown as Env;
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env: envWithDbBinding, now: NOW, fetchImpl });

    expect((await repo.listActiveSources())[0].lastError).toMatch(/DB/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
