import { describe, expect, it } from "vitest";
import { createTestWorker } from "./helpers/worker.js";

describe("failed-publish signal — dashboard route", () => {
  it("shows the latest failure's error on a draft back in Needs approval", async () => {
    const w = createTestWorker();
    // trg_publish_jobs_require_approval requires approved_at to be set on
    // the draft at the moment each publish_jobs row is inserted; clear it
    // afterward to simulate the approval having already been consumed.
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at) VALUES ('d1','T','body','tag','2026-01-01T00:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','failed','manual','first failure','2026-01-01T00:00:00.000Z','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j2','d1','body','["body"]','failed','manual','second failure','2026-01-02T00:00:00.000Z','t')`);
    w.db.exec(`UPDATE drafts SET approved_at = NULL WHERE id = 'd1'`);
    const html = await (await w.get("/")).text();
    expect(html).toContain("Last publish attempt failed — second failure");
    expect(html).not.toContain("first failure");
  });

  it("shows no badge once the draft later publishes successfully", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at) VALUES ('d1','T','body','tag','2026-01-01T00:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','failed','manual','old failure','2026-01-01T00:00:00.000Z','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j2','d1','body','["body"]','published','manual','','2026-01-02T00:00:00.000Z','t')`);
    w.db.exec(`UPDATE drafts SET approved_at = NULL WHERE id = 'd1'`);
    const html = await (await w.get("/")).text();
    expect(html).not.toContain("Last publish attempt failed");
  });
});
