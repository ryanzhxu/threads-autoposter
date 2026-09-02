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
});
