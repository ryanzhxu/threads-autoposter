import { describe, expect, it } from "vitest";
import { createTestWorker } from "./helpers/worker.js";

describe("publish history — draft reference", () => {
  it("links a publish-history row back to its draft", async () => {
    const w = createTestWorker();
    // trg_publish_jobs_require_approval requires approved_at to be set on
    // the draft at the moment the publish_jobs row is inserted; clear it
    // afterward to simulate the approval having already been consumed.
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at) VALUES ('d1','My post','body','tag','2026-01-01T00:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','published','manual','t','t')`);
    w.db.exec(`UPDATE drafts SET approved_at = NULL WHERE id = 'd1'`);
    const html = await (await w.get("/scheduled")).text();
    expect(html).toContain('<a href="/drafts?draftId=d1">My post</a>');
  });

  it("falls back to '(deleted draft)' when the draft no longer exists", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at) VALUES ('d1','Gone','body','tag','2026-01-01T00:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','published','manual','t','t')`);
    w.db.exec(`UPDATE drafts SET approved_at = NULL WHERE id = 'd1'`);
    // Foreign key cascade deletes the job row along with the draft in
    // production; disable it here only to exercise the LEFT JOIN's fallback
    // rendering path in isolation.
    w.db.exec("PRAGMA foreign_keys = OFF;");
    w.db.exec("DELETE FROM drafts WHERE id = 'd1'");
    w.db.exec("PRAGMA foreign_keys = ON;");
    const html = await (await w.get("/scheduled")).text();
    expect(html).toContain("(deleted draft)");
  });
});
