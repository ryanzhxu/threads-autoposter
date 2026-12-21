import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";

describe("migrations", () => {
  it("applies every migration in order without error", () => {
    const db = createTestD1();
    const files = applyAllMigrations(db);
    expect(files[0]).toBe("0001_initial.sql");
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the nine live Quirky drafts addressable by their orbit-handoff prefix", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%'")
      .first<{ n: number }>();

    // 0002 seeds 9 English plus 9 HK Cantonese drafts under that prefix.
    expect(row?.n).toBe(18);
  });

  it("leaves every seeded draft publishable, meaning it still has a body", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' AND (body IS NULL OR body = '')"
      )
      .first<{ n: number }>();

    expect(row?.n).toBe(0);
  });

  it("creates the phase 1 traffic tables", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all<{ name: string }>();
    const names = tables.results.map((t) => t.name);

    expect(names).toContain("products");
    expect(names).toContain("traffic_sources");
    expect(names).toContain("traffic_daily");
  });

  it("seeds the Quirky product row", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare("SELECT slug, name, url, status FROM products WHERE slug = ?")
      .bind("quirky")
      .first<{ slug: string; name: string; url: string; status: string }>();

    expect(row?.name).toBe("Quirky");
    expect(row?.url).toBe("https://quirky.gg");
    expect(row?.status).toBe("active");
  });

  it("keeps geo_signals, because its data is not migrated yet", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='geo_signals'")
      .first<{ name: string }>();
    expect(row?.name).toBe("geo_signals");
  });

  it("enforces one row per product, date, and metric", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const productId = (
      await db.prepare("SELECT id FROM products WHERE slug='quirky'").first<{ id: string }>()
    )?.id as string;

    const insert =
      "INSERT INTO traffic_daily (product_id, date, metric, value, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)";
    await db.prepare(insert).bind(productId, "2026-08-31", "pageviews", 10, "cloudflare_zone", "t").run();

    await expect(
      db.prepare(insert).bind(productId, "2026-08-31", "pageviews", 99, "cloudflare_zone", "t").run()
    ).rejects.toThrow();
  });

  it("re-running 0004 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  it("creates the link tables and enforces a unique code", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const insert = "INSERT INTO links (id, code, product_id, destination_url, created_at) VALUES (?, ?, ?, ?, ?)";
    await db.prepare(insert).bind("l1", "mkt_aaa111", "prod_quirky", "https://quirky.gg", "t").run();

    await expect(
      db.prepare(insert).bind("l2", "mkt_aaa111", "prod_quirky", "https://quirky.gg", "t").run()
    ).rejects.toThrow();
  });

  it("adds the workflow columns to drafts", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const cols = await db.prepare("PRAGMA table_info(drafts)").all<{ name: string }>();
    const names = cols.results.map((c) => c.name);
    for (const col of ["product_id", "link_id", "locale", "approved_at", "approved_by"]) {
      expect(names).toContain(col);
    }
  });

  it("leaves the eighteen campaign drafts unapproved and intact", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' AND approved_at IS NULL")
      .first<{ n: number }>();
    expect(row?.n).toBe(18);
  });

  it("refuses a publish job for an unapproved draft", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await expect(
      db.prepare(
        `INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
         VALUES ('j1', ?, 'body', '[]', 'queued', 'manual', 't', 't')`
      ).bind(draftId).run()
    ).rejects.toThrow(/approval/i);
  });

  it("allows a publish job once the draft is approved", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z', approved_by = 'ryan' WHERE id = ?").bind(draftId).run();
    await db.prepare(
      `INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
       VALUES ('j2', ?, 'body', '[]', 'queued', 'manual', 't', 't')`
    ).bind(draftId).run();

    const row = await db.prepare("SELECT COUNT(*) AS n FROM publish_jobs WHERE id = 'j2'").first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("re-running 0006 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  it("refuses setting approved_at to an empty string", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await expect(
      db.prepare("UPDATE drafts SET approved_at = '' WHERE id = ?").bind(draftId).run()
    ).rejects.toThrow(/blank/i);
  });

  it("allows setting approved_at to a real timestamp", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z' WHERE id = ?").bind(draftId).run();
    const row = await db.prepare("SELECT approved_at FROM drafts WHERE id = ?").bind(draftId).first<{ approved_at: string }>();
    expect(row?.approved_at).toBe("2026-09-02T00:00:00.000Z");
  });

  it("allows setting approved_at back to NULL, since revocation depends on it", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z' WHERE id = ?").bind(draftId).run();
    await db.prepare("UPDATE drafts SET approved_at = NULL WHERE id = ?").bind(draftId).run();
    const row = await db.prepare("SELECT approved_at FROM drafts WHERE id = ?").bind(draftId).first<{ approved_at: string | null }>();
    expect(row?.approved_at).toBeNull();
  });

  it("refuses inserting a draft with a blank approved_at", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    await expect(
      db.prepare(
        "INSERT INTO drafts (id, title, body, created_at, updated_at, approved_at) VALUES ('d-blank', 't', 'b', 't', 't', '')"
      ).run()
    ).rejects.toThrow(/blank/i);
  });

  it("refuses reassigning a publish job's draft_id to an unapproved draft", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const rows = await db
      .prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 2")
      .all<{ id: string }>();
    const [approvedId, unapprovedId] = rows.results.map((r) => r.id);

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z', approved_by = 'ryan' WHERE id = ?").bind(approvedId).run();
    await db.prepare(
      `INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
       VALUES ('j3', ?, 'body', '[]', 'queued', 'manual', 't', 't')`
    ).bind(approvedId).run();

    await expect(
      db.prepare("UPDATE publish_jobs SET draft_id = ? WHERE id = 'j3'").bind(unapprovedId).run()
    ).rejects.toThrow(/approval/i);
  });

  it("allows reassigning a publish job's draft_id to an approved draft", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const rows = await db
      .prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 2")
      .all<{ id: string }>();
    const [draftA, draftB] = rows.results.map((r) => r.id);

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z', approved_by = 'ryan' WHERE id = ?").bind(draftA).run();
    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z', approved_by = 'ryan' WHERE id = ?").bind(draftB).run();
    await db.prepare(
      `INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
       VALUES ('j4', ?, 'body', '[]', 'queued', 'manual', 't', 't')`
    ).bind(draftA).run();

    await db.prepare("UPDATE publish_jobs SET draft_id = ? WHERE id = 'j4'").bind(draftB).run();
    const row = await db.prepare("SELECT draft_id FROM publish_jobs WHERE id = 'j4'").first<{ draft_id: string }>();
    expect(row?.draft_id).toBe(draftB);
  });

  it("still allows ordinary publish_jobs status updates that leave draft_id untouched", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const draftId = (
      await db.prepare("SELECT id FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' LIMIT 1").first<{ id: string }>()
    )?.id as string;

    await db.prepare("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z', approved_by = 'ryan' WHERE id = ?").bind(draftId).run();
    await db.prepare(
      `INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
       VALUES ('j5', ?, 'body', '[]', 'queued', 'manual', 't', 't')`
    ).bind(draftId).run();

    // Mirrors the UPDATEs worker/repositories.ts runs during a normal publish:
    // status/started_at, then status/provider_post_id/published_url/error_message/finished_at.
    // Neither touches draft_id, so the reassignment trigger must not fire.
    await db.prepare("UPDATE publish_jobs SET status = 'publishing', started_at = ? WHERE id = ?").bind("2026-09-02T00:01:00.000Z", "j5").run();
    await db
      .prepare(
        "UPDATE publish_jobs SET status = 'published', provider_post_id = ?, published_url = ?, error_message = ?, finished_at = ? WHERE id = ?"
      )
      .bind("post123", "https://threads.net/x", "", "2026-09-02T00:02:00.000Z", "j5")
      .run();

    const row = await db.prepare("SELECT status, draft_id FROM publish_jobs WHERE id = 'j5'").first<{ status: string; draft_id: string }>();
    expect(row?.status).toBe("published");
    expect(row?.draft_id).toBe(draftId);
  });

  it("creates the blocked_publishes table", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='blocked_publishes'").first<{ name: string }>();
    expect(row?.name).toBe("blocked_publishes");
  });

  it("adds the nullable snapshot columns to publish_jobs", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const cols = await db.prepare("PRAGMA table_info(publish_jobs)").all<{ name: string }>();
    const names = cols.results.map((c) => c.name);
    expect(names).toContain("hashtags_snapshot");
    expect(names).toContain("media_url_snapshot");
  });

  it("re-running 0010 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  it("creates the engagement_candidates table", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='engagement_candidates'").first<{ name: string }>();
    expect(row?.name).toBe("engagement_candidates");
  });

  it("enforces one row per post_url", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const insert = "INSERT INTO engagement_candidates (id, source, post_url, discovered_at) VALUES (?, ?, ?, ?)";
    await db.prepare(insert).bind("c1", "search", "https://www.threads.com/@a/post/1", "t").run();
    await expect(
      db.prepare(insert).bind("c2", "manual", "https://www.threads.com/@a/post/1", "t").run()
    ).rejects.toThrow();
  });

  it("seeds vancouverbusmap, courtly, and neonkeep", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    for (const slug of ["vancouverbusmap", "courtly", "neonkeep"]) {
      const row = await db.prepare("SELECT status FROM products WHERE slug = ?").bind(slug).first<{ status: string }>();
      expect(row?.status).toBe("active");
    }
  });

  it("re-running 0011 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  it("adds summary and surfaced_at to engagement_candidates, defaulted for existing rows", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    await db.prepare("INSERT INTO engagement_candidates (id, source, post_url, discovered_at) VALUES (?, ?, ?, ?)").bind("c1", "search", "https://www.threads.com/@a/post/2", "t").run();
    const row = await db.prepare("SELECT summary, surfaced_at FROM engagement_candidates WHERE id = ?").bind("c1").first<{ summary: string; surfaced_at: string | null }>();
    expect(row?.summary).toBe("");
    expect(row?.surfaced_at).toBeNull();
  });

  it("re-running 0012 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  it("creates the engagement_runs table", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='engagement_runs'").first<{ name: string }>();
    expect(row?.name).toBe("engagement_runs");
  });

  it("re-running 0013 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });

  // Registered after a live Cloudflare account scan found these real deployed
  // projects missing from the products table entirely - that gap, not a
  // matching bug, was why they showed up as "not yet linked to a project."
  it("seeds the projects found deployed but unregistered during the live account scan", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const expected: Record<string, string> = {
      clinic: "https://clinic.ryanxu.dev",
      positionlens: "https://position-lens.ryanxu.dev",
      farewatch: "https://farewatch.ryanxu.dev",
      bubblewaffle: "https://bubble.ryanxu.dev",
      pass10x: "https://parking.ryanxu.dev",
      financeweb: "https://stock.ryanxu.dev",
      personalsite: "https://ryanxu.dev",
      fillpdf: "https://formfill.ryanxu.dev"
    };
    for (const [slug, url] of Object.entries(expected)) {
      const row = await db.prepare("SELECT status, url FROM products WHERE slug = ?").bind(slug).first<{ status: string; url: string }>();
      expect(row?.status).toBe("active");
      expect(row?.url).toBe(url);
    }
  });

  it("re-running 0014 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });
});
