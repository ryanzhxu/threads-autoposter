import { beforeEach, describe, expect, it } from "vitest";
import { MetricOwnershipError } from "../worker/traffic/metrics.js";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";

let db: TestD1;
let repo: TrafficRepository;

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  repo = new TrafficRepository(db);
});

describe("TrafficRepository", () => {
  it("lists the seeded product", async () => {
    const products = await repo.listProducts();
    expect(products.map((p) => p.slug)).toEqual([
      "bubblewaffle", "clinic", "courtly", "farewatch", "fillpdf", "financeweb",
      "neonkeep", "pass10x", "personalsite", "positionlens", "quirky", "vancouverbusmap"
    ]);
    const quirkyProduct = products.find((p) => p.slug === "quirky");
    expect(quirkyProduct?.name).toBe("Quirky");
  });

  it("finds a product by slug and returns null for an unknown one", async () => {
    expect((await repo.getProductBySlug("quirky"))?.id).toBe("prod_quirky");
    expect(await repo.getProductBySlug("nope")).toBeNull();
  });

  it("upserts a daily point and overwrites it on re-fetch", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" }
    ]);
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 137, source: "cloudflare_zone" }
    ]);

    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe(137);
  });

  it("rejects a point whose metric the writing tier does not own", async () => {
    await expect(
      repo.upsertDaily("prod_quirky", [
        { date: "2026-08-31", metric: "signups", value: 5, source: "cloudflare_zone" }
      ])
    ).rejects.toThrow(MetricOwnershipError);
  });

  it("writes nothing at all when one point in the batch is rejected", async () => {
    await expect(
      repo.upsertDaily("prod_quirky", [
        { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" },
        { date: "2026-08-31", metric: "signups", value: 5, source: "cloudflare_zone" }
      ])
    ).rejects.toThrow(MetricOwnershipError);

    expect(await repo.listDaily("prod_quirky", "2026-08-01")).toEqual([]);
  });

  it("lets both tiers write their own metrics for the same product and date", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" },
      { date: "2026-08-31", metric: "plays", value: 42, source: "app_endpoint" }
    ]);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual(["pageviews", "plays"]);
  });

  it("returns null, not zero, for a date with no row", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-29", metric: "pageviews", value: 10, source: "cloudflare_zone" },
      { date: "2026-08-31", metric: "pageviews", value: 30, source: "cloudflare_zone" }
    ]);

    const series = await repo.seriesFor("prod_quirky", "pageviews", "2026-08-29");
    const gap = series.find((point) => point.date === "2026-08-30");
    expect(gap).toBeDefined();
    expect(gap?.value).toBeNull();
  });

  it("records a source failure without clearing the last success time", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{}',1,'t','t')`);

    await repo.recordSourceSuccess("src_a", "2026-08-31T10:00:00.000Z");
    await repo.recordSourceFailure("src_a", "2026-08-31T11:00:00.000Z", "HTTP 503");

    const sources = await repo.listActiveSources();
    expect(sources[0].lastError).toBe("HTTP 503");
    expect(sources[0].lastPolledAt).toBe("2026-08-31T10:00:00.000Z");
  });

  it("clears last_error on the next success", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{}',1,'t','t')`);

    await repo.recordSourceFailure("src_a", "2026-08-31T11:00:00.000Z", "HTTP 503");
    await repo.recordSourceSuccess("src_a", "2026-08-31T12:00:00.000Z");

    expect((await repo.listActiveSources())[0].lastError).toBeNull();
  });

  it("omits inactive sources", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_off','prod_quirky','app_endpoint','api','{}',0,'t','t')`);
    expect(await repo.listActiveSources()).toEqual([]);
  });

  it("parses config_json into an object", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{"zoneTag":"abc123"}',1,'t','t')`);
    expect((await repo.listActiveSources())[0].config.zoneTag).toBe("abc123");
  });

  it("treats malformed config_json as empty rather than throwing", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_bad','prod_quirky','cloudflare_zone','zone','not json',1,'t','t')`);
    expect((await repo.listActiveSources())[0].config).toEqual({});
  });
});
