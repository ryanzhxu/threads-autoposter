import { describe, expect, it } from "vitest";
import { createTestWorker } from "./helpers/worker.js";

describe("approved, awaiting schedule — dashboard route", () => {
  it("shows an approved draft with no schedule", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at)
               VALUES ('d1','T','body','tag','2026-09-02T11:00:00.000Z','ryan','t','t')`);
    const html = await (await w.get("/")).text();
    expect(html).toContain("Approved — awaiting schedule");
    expect(html).toContain("/drafts/d1/publish-now");
  });

  it("excludes an approved draft that already has an active schedule", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at)
               VALUES ('d1','T','body','tag','2026-09-02T11:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d1','l','once','2030-01-01T00:00:00.000Z','','09:00','UTC',1,1,'2030-01-01T00:00:00.000Z','t','t')`);
    const html = await (await w.get("/")).text();
    expect(html).not.toContain("Approved — awaiting schedule");
  });

  it("still shows an approved draft whose only schedule is paused", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, approved_at, approved_by, created_at, updated_at)
               VALUES ('d1','T','body','tag','2026-09-02T11:00:00.000Z','ryan','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d1','l','once','2030-01-01T00:00:00.000Z','','09:00','UTC',0,1,'2030-01-01T00:00:00.000Z','t','t')`);
    const html = await (await w.get("/")).text();
    expect(html).toContain("Approved — awaiting schedule");
  });
});
