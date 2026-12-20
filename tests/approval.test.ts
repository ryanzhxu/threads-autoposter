import { beforeEach, describe, expect, it } from "vitest";
import { D1DraftRepository } from "../worker/repositories.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";
import { WorkerApp } from "../worker/app.js";
import { createTestWorker } from "./helpers/worker.js";

let db: TestD1;
let drafts: D1DraftRepository;

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  drafts = new D1DraftRepository(db);
});

describe("draft approval", () => {
  it("a new draft starts unapproved", async () => {
    const draft = await drafts.saveDraft({ body: "hello world" });
    expect(draft.approvedAt).toBeNull();
    expect(draft.approvedBy).toBe("");
  });

  it("approveDraft records who approved and when", async () => {
    const draft = await drafts.saveDraft({ body: "hello world" });
    await drafts.approveDraft(draft.id, "ryan");
    const after = await drafts.getDraft(draft.id);
    expect(after?.approvedAt).not.toBeNull();
    expect(after?.approvedBy).toBe("ryan");
  });

  it("consumeApproval clears it, so approval never carries to a second post", async () => {
    const draft = await drafts.saveDraft({ body: "hello world" });
    await drafts.approveDraft(draft.id, "ryan");
    await drafts.consumeApproval(draft.id);
    const after = await drafts.getDraft(draft.id);
    expect(after?.approvedAt).toBeNull();
  });

  it("editing an approved draft revokes the approval", async () => {
    const draft = await drafts.saveDraft({ body: "original text" });
    await drafts.approveDraft(draft.id, "ryan");
    const edited = await drafts.saveDraft({ id: draft.id, body: "different text" });
    expect(edited.approvedAt).toBeNull();
  });

  it("carries product, link, and locale through save and read", async () => {
    db.exec("INSERT INTO links (id, code, product_id, destination_url, created_at) VALUES ('l1','mkt_aaa111','prod_quirky','https://quirky.gg','t')");
    const draft = await drafts.saveDraft({ body: "promo", productId: "prod_quirky", linkId: "l1", locale: "yue" });
    const after = await drafts.getDraft(draft.id);
    expect(after?.productId).toBe("prod_quirky");
    expect(after?.linkId).toBe("l1");
    expect(after?.locale).toBe("yue");
  });

  it("defaults product, link, and locale to null or empty", async () => {
    const draft = await drafts.saveDraft({ body: "plain" });
    expect(draft.productId).toBeNull();
    expect(draft.linkId).toBeNull();
    expect(draft.locale).toBe("");
  });
});

describe("scheduled publishing respects approval", () => {
  it("skips an unapproved draft, keeps going, and reports it as blocked", async () => {
    const w = createTestWorker();
    const now = "2026-09-02T12:00:00.000Z";
    const past = "2026-09-02T11:00:00.000Z";

    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_blocked','Blocked','no approval','t','t')`);
    w.db.exec(`INSERT INTO drafts (id, title, body, approved_at, approved_by, created_at, updated_at) VALUES ('d_ok','Ok','approved body','${past}','ryan','t','t')`);
    for (const [id, draftId] of [["s1", "d_blocked"], ["s2", "d_ok"]]) {
      w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
                 VALUES ('${id}','${draftId}','l','once','${past}','','09:00','UTC',1,1,'${past}','t','t')`);
    }

    const result = await w.app.enqueueDueSchedules(now);

    expect(result.enqueued).toBe(1);
    expect(result.blocked).toEqual(["d_blocked"]);
    expect(w.queueSends).toHaveLength(1);
  });

  it("does not deactivate a blocked 'once' schedule, and leaves its next_run_at alone", async () => {
    const w = createTestWorker();
    const now = "2026-09-02T12:00:00.000Z";
    const past = "2026-09-02T11:00:00.000Z";

    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_blocked','Blocked','no approval','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d_blocked','l','once','${past}','','09:00','UTC',1,1,'${past}','t','t')`);

    const result = await w.app.enqueueDueSchedules(now);
    expect(result.blocked).toEqual(["d_blocked"]);
    expect(result.enqueued).toBe(0);

    const row = await w.db.prepare("SELECT is_active, next_run_at FROM schedules WHERE id = ?").bind("s1").first<{ is_active: number; next_run_at: string }>();
    expect(row?.is_active).toBe(1);
    expect(row?.next_run_at).toBe(past);
  });

  it("enqueues a blocked schedule on the next tick once its draft is approved", async () => {
    const w = createTestWorker();
    const past = "2026-09-02T11:00:00.000Z";
    const firstTick = "2026-09-02T12:00:00.000Z";
    const secondTick = "2026-09-02T12:01:00.000Z";

    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_blocked','Blocked','no approval','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d_blocked','l','once','${past}','','09:00','UTC',1,1,'${past}','t','t')`);

    const firstResult = await w.app.enqueueDueSchedules(firstTick);
    expect(firstResult.blocked).toEqual(["d_blocked"]);
    expect(w.queueSends).toHaveLength(0);

    w.db.exec(`UPDATE drafts SET approved_at = '${firstTick}', approved_by = 'ryan' WHERE id = 'd_blocked'`);

    const secondResult = await w.app.enqueueDueSchedules(secondTick);
    expect(secondResult.blocked).toEqual([]);
    expect(secondResult.enqueued).toBe(1);
    expect(w.queueSends).toHaveLength(1);
  });

  it("does not advance a blocked recurring schedule's next_run_at", async () => {
    const w = createTestWorker();
    const now = "2026-09-02T12:00:00.000Z";
    const past = "2026-09-02T11:00:00.000Z";

    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_blocked','Blocked','no approval','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d_blocked','l','daily','','','09:00','UTC',1,1,'${past}','t','t')`);

    const result = await w.app.enqueueDueSchedules(now);
    expect(result.blocked).toEqual(["d_blocked"]);

    const row = await w.db.prepare("SELECT is_active, next_run_at FROM schedules WHERE id = ?").bind("s1").first<{ is_active: number; next_run_at: string }>();
    expect(row?.is_active).toBe(1);
    expect(row?.next_run_at).toBe(past);
  });

  it("still marks a schedule whose draft has an empty body, same as before the fix", async () => {
    const w = createTestWorker();
    const now = "2026-09-02T12:00:00.000Z";
    const past = "2026-09-02T11:00:00.000Z";

    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_empty','Empty','   ','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s1','d_empty','l','once','${past}','','09:00','UTC',1,1,'${past}','t','t')`);

    const result = await w.app.enqueueDueSchedules(now);
    expect(result.blocked).toEqual([]);
    expect(result.enqueued).toBe(0);

    const row = await w.db.prepare("SELECT is_active FROM schedules WHERE id = ?").bind("s1").first<{ is_active: number }>();
    expect(row?.is_active).toBe(0);
  });

  it("records a blocked schedule so the operator can see it", async () => {
    const w = createTestWorker();
    const past = "2026-09-02T11:00:00.000Z";
    w.db.exec(`INSERT INTO drafts (id, title, body, created_at, updated_at) VALUES ('d_b','B','unapproved body','t','t')`);
    w.db.exec(`INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, next_run_at, created_at, updated_at)
               VALUES ('s_b','d_b','l','once','${past}','','09:00','UTC',1,1,'${past}','t','t')`);

    await w.app.enqueueDueSchedules("2026-09-02T12:00:00.000Z");

    const row = await w.db.prepare("SELECT draft_id FROM blocked_publishes WHERE draft_id = 'd_b'").first<{ draft_id: string }>();
    expect(row?.draft_id).toBe("d_b");

    const html = await (await w.get("/")).text();
    expect(html).toMatch(/blocked/i);
  });

  it("blocks approval when the draft has no topic tag", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','T','hello','','t','t')`);
    const response = await w.postForm("/drafts/d1/approve", {});
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toMatch(/flash=.*topic/i);
    const row = await w.db.prepare("SELECT approved_at FROM drafts WHERE id='d1'").first<{ approved_at: string | null }>();
    expect(row?.approved_at).toBeNull();
  });
});
