# Draft Lifecycle Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface three draft/job states that the backend already tracks but no page shows: approved-but-unscheduled drafts, a failed-publish signal on cards that reappear for re-approval, and which draft a publish-history row belongs to.

**Architecture:** All three are read-side additions to the existing server-rendered dashboard (`worker/app.ts` route handlers + `src/views/*.ts` render functions) and the `D1PublishJobRepository`. No new tables or migrations — every new field is derived from data that already exists (`drafts.approved_at`, `schedules.is_active`, `publish_jobs.status`/`created_at`, a join to `drafts.title`).

**Tech Stack:** Cloudflare Workers, D1 (SQLite), TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-draft-lifecycle-visibility-design.md`

## Global Constraints

- Approval is single-use and cleared the instant a job is created
  (`enqueueJob` → `consumeApproval`, `worker/app.ts:264-280`) — a draft with
  `approvedAt` set can never already have a `queued`/`publishing` job.
- "Approved — awaiting schedule" must exclude a draft that has an **active**
  schedule (`schedules.is_active = 1`) — a paused schedule does not count as
  a real next step, so a draft behind a paused schedule still shows.
- The failed-publish badge reflects only the **most recent** `publish_jobs`
  row for a draft, never "has ever failed" — a draft that failed once and
  later published successfully must show no badge.
- A deleted draft referenced by a `publish_jobs` row (FK cascade actually
  prevents this today, but the join must still degrade gracefully) renders
  exactly the text `(deleted draft)`, never a blank cell or a broken link.
- New section heading copy is exactly **"Approved — awaiting schedule"**;
  the failed-publish pill copy is exactly **"Last publish attempt failed — "**
  followed by the job's `error_message`, in the same `pill error` style as
  the existing blocked-publish pill (`src/views/render.ts:197`).
- No schema changes — every new field comes from existing columns.

## Review Focus

- A draft approved behind a **paused** schedule (`is_active = 0`) still
  shows in "Approved — awaiting schedule" — pinned in Task 1.
- A draft with **no publish-job history at all** shows no failed-publish
  badge — pinned in Task 2 (baseline/regression for the new map).
- A draft that **failed twice** shows the error from the most recent
  failure, not an older one — pinned in Task 2.
- A draft that **failed once, then later published successfully** carries
  no stale failed badge — pinned in Task 2.
- A publish-history row whose draft has been deleted renders
  `(deleted draft)` instead of a blank cell or a thrown error — pinned in
  Task 3.

---

### Task 1: "Approved — awaiting schedule" dashboard section

**Files:**
- Modify: `src/views/render.ts:182-308`
- Modify: `worker/app.ts:719-794`
- Modify: `tests/views.test.ts:31-44` (fixture)
- Create: `tests/approved-awaiting-schedule.test.ts`

**Interfaces:**
- Consumes: existing `Draft` type (`src/types/domain.ts`, has `approvedAt`),
  existing `ScheduleWithDraft` type (has `draftId`, `isActive`), both already
  loaded in the `/` route's `Promise.all` (`worker/app.ts:719-731`, as
  `allDrafts` and `allSchedules`).
- Produces: `renderDashboardPage` gains a required `approvedAwaitingSchedule:
  Draft[]` input field. `src/views/render.ts` exports no new names other than
  the two internal functions below (not exported — used only within the
  file, same as `draftCard`/`needsApprovalSection` today).

- [ ] **Step 1: Write the failing render-unit tests**

In `tests/views.test.ts`, add `approvedAwaitingSchedule: []` to the
`emptyDashboard` fixture (alongside `blockedDraftIds: []`), then add:

```ts
describe("approved, awaiting schedule", () => {
  it("shows the section for an approved draft with no active schedule", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      approvedAwaitingSchedule: [draftFixture({ id: "d1", approvedAt: "2026-01-01T00:00:00.000Z" })]
    });
    expect(html).toContain("Approved — awaiting schedule");
    expect(html).toContain('action="/drafts/d1/publish-now"');
  });

  it("omits the section entirely when there is nothing approved and unscheduled", () => {
    const html = renderDashboardPage(emptyDashboard);
    expect(html).not.toContain("Approved — awaiting schedule");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/views.test.ts -t "approved, awaiting schedule"`
Expected: FAIL — `approvedAwaitingSchedule` missing from the input type /
section text not found.

- [ ] **Step 3: Implement the render functions in `src/views/render.ts`**

Add two functions near `needsApprovalSection` (`render.ts:214-227`):

```ts
function approvedAwaitingScheduleCard(draft: Draft, accountHandle: string | null | undefined): string
function approvedAwaitingScheduleSection(drafts: Draft[], accountHandle: string | null | undefined): string
```

`approvedAwaitingScheduleCard` reuses the same preview markup as `draftCard`
(avatar/handle/topic-tag/body/thread-note — pull the shared block out of
`draftCard` into a small helper if that's the cleanest way to avoid
duplicating it, or inline it; either is fine) but its action row has only
two buttons: `Publish now` (`<form method="post" action="/drafts/{id}/publish-now">`,
same button markup `draftCard` already uses for other actions) and a plain
link `<a class="button secondary" href="/scheduled">Create a schedule</a>`.
No Approve/Edit/Reject buttons on this card.

`approvedAwaitingScheduleSection` returns `""` when `drafts.length === 0`
(so the section is fully absent, not an empty `<details>`); otherwise the
same `<details open>` + `<summary>` pattern as `needsApprovalSection`, with
heading text exactly `Approved — awaiting schedule`.

In `renderDashboardPage`, add `approvedAwaitingSchedule: Draft[];` to the
input interface (`render.ts:229-244`) and call
`approvedAwaitingScheduleSection(input.approvedAwaitingSchedule, input.accountHandle)`
immediately after the existing `needsApprovalUnassigned` block and before
the `<section class="grid three"` traffic tiles.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/views.test.ts -t "approved, awaiting schedule"`
Expected: PASS

- [ ] **Step 5: Write the failing route-level tests**

Create `tests/approved-awaiting-schedule.test.ts`:

```ts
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
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run tests/approved-awaiting-schedule.test.ts`
Expected: FAIL — route doesn't compute or pass `approvedAwaitingSchedule` yet.

- [ ] **Step 7: Wire the route in `worker/app.ts`**

Immediately after the existing `const needsApproval = allDrafts.filter(...)`
line (`worker/app.ts:761`), add:

```ts
const scheduledDraftIds = new Set(allSchedules.filter((s) => s.isActive).map((s) => s.draftId));
const approvedAwaitingSchedule = allDrafts.filter((d) => d.approvedAt && !scheduledDraftIds.has(d.id));
```

Add `approvedAwaitingSchedule,` to the `renderDashboardPage({...})` call
object (`worker/app.ts:773-794`).

- [ ] **Step 8: Run tests to verify they pass**

Run: `npx vitest run tests/approved-awaiting-schedule.test.ts tests/views.test.ts`
Expected: PASS

- [ ] **Step 9: Run the full test suite**

Run: `npx vitest run`
Expected: PASS (no regressions in other dashboard tests)

- [ ] **Step 10: Commit**

```bash
git add src/views/render.ts worker/app.ts tests/views.test.ts tests/approved-awaiting-schedule.test.ts
git commit -m "feat: show approved drafts awaiting a schedule on the dashboard"
```

---

### Task 2: Failed-publish signal on Needs-approval cards

**Files:**
- Modify: `worker/app.ts:754-794`
- Modify: `src/views/render.ts:182-308`
- Modify: `tests/views.test.ts:31-44` (fixture)
- Create: `tests/failed-publish-signal.test.ts`

**Interfaces:**
- Consumes: `publish_jobs` table directly via `this.env.DB`, same pattern as
  the existing `settledDraftIds` query (`worker/app.ts:754-761`).
- Produces: `renderDashboardPage` gains a required `failedJobsByDraft:
  Map<string, string>` input field (`draftId` → latest failed job's
  `error_message`). `draftCard`'s signature grows one parameter.

- [ ] **Step 1: Write the failing render-unit tests**

In `tests/views.test.ts`, add `failedJobsByDraft: new Map()` to
`emptyDashboard`, then add:

```ts
describe("failed-publish signal", () => {
  it("shows the last failure's error message on a draft's card", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ id: "d1" })],
      failedJobsByDraft: new Map([["d1", "Threads account is not connected yet."]])
    });
    expect(html).toContain("Last publish attempt failed — Threads account is not connected yet.");
  });

  it("shows no badge for a draft with no publish-job history", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ id: "d1" })]
    });
    expect(html).not.toContain("Last publish attempt failed");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/views.test.ts -t "failed-publish signal"`
Expected: FAIL

- [ ] **Step 3: Thread `failedJobsByDraft` through `src/views/render.ts`**

Add `failedJobsByDraft: Map<string, string>;` to `renderDashboardPage`'s
input interface. Pass it down through both `needsApprovalSection(...)` call
sites (`render.ts:255-260`) and the `needsApprovalSection` function itself
into `draftCard(draft, accountHandle, blockedDraftIds, failedJobsByDraft)`.
Inside `draftCard`, render the pill right after the existing blocked-pill
line (`render.ts:197`):

```ts
${failedJobsByDraft.get(draft.id) ? `<span class="pill error">Last publish attempt failed — ${escapeHtml(failedJobsByDraft.get(draft.id)!)}</span>` : ""}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/views.test.ts -t "failed-publish signal"`
Expected: PASS

- [ ] **Step 5: Write the failing route-level tests**

Create `tests/failed-publish-signal.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createTestWorker } from "./helpers/worker.js";

describe("failed-publish signal — dashboard route", () => {
  it("shows the latest failure's error on a draft back in Needs approval", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','T','body','tag','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','failed','manual','first failure','2026-01-01T00:00:00.000Z','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j2','d1','body','["body"]','failed','manual','second failure','2026-01-02T00:00:00.000Z','t')`);
    const html = await (await w.get("/")).text();
    expect(html).toContain("Last publish attempt failed — second failure");
    expect(html).not.toContain("first failure");
  });

  it("shows no badge once the draft later publishes successfully", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','T','body','tag','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','failed','manual','old failure','2026-01-01T00:00:00.000Z','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, error_message, created_at, updated_at)
               VALUES ('j2','d1','body','["body"]','published','manual','','2026-01-02T00:00:00.000Z','t')`);
    const html = await (await w.get("/")).text();
    expect(html).not.toContain("Last publish attempt failed");
  });
});
```

- [ ] **Step 6: Run tests to verify they fail**

Run: `npx vitest run tests/failed-publish-signal.test.ts`
Expected: FAIL — route doesn't compute `failedJobsByDraft` yet.

- [ ] **Step 7: Add the query and wiring in `worker/app.ts`**

Immediately after the `settledDraftIds` block (`worker/app.ts:754-761`),
add:

```ts
const latestFailedRows = await this.env.DB
  .prepare(`
    SELECT pj.draft_id AS draft_id, pj.error_message AS error_message
    FROM publish_jobs pj
    WHERE pj.status = 'failed'
      AND pj.created_at = (SELECT MAX(pj2.created_at) FROM publish_jobs pj2 WHERE pj2.draft_id = pj.draft_id)
  `)
  .all<{ draft_id: string; error_message: string }>();
const failedJobsByDraft = new Map(latestFailedRows.results.map((r) => [String(r.draft_id), String(r.error_message)]));
```

Add `failedJobsByDraft,` to the `renderDashboardPage({...})` call object.

- [ ] **Step 8: Run tests to verify they pass**

Run: `npx vitest run tests/failed-publish-signal.test.ts tests/views.test.ts`
Expected: PASS

- [ ] **Step 9: Run the full test suite**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add worker/app.ts src/views/render.ts tests/views.test.ts tests/failed-publish-signal.test.ts
git commit -m "feat: flag drafts that reappear in Needs approval because their last publish attempt failed"
```

---

### Task 3: Publish history shows which draft each job belongs to

**Files:**
- Modify: `src/types/domain.ts`
- Modify: `src/ports/async-publishing.ts:27-34`
- Modify: `worker/repositories.ts:54-65,225-228`
- Modify: `src/views/scheduled-history.ts`
- Modify: `tests/scheduled-history.test.ts`
- Create: `tests/publish-history-draft-reference.test.ts`

**Interfaces:**
- Consumes: existing `publish_jobs`/`drafts` tables; existing `mapJob`
  function in `worker/repositories.ts:54-65`.
- Produces: new exported type `PublishJobWithDraft` (in
  `src/types/domain.ts`, mirrors `ScheduleWithDraft`'s shape:
  `interface PublishJobWithDraft extends PublishJob { draftTitle: string | null }`).
  `PublishJobRepository.listRecentJobs` return type becomes
  `Promise<PublishJobWithDraft[]>`. `renderScheduledHistoryPage`'s `jobs`
  input becomes `PublishJobWithDraft[]`.

- [ ] **Step 1: Write the failing tests — render-unit and route-level**

In `tests/scheduled-history.test.ts`, add a `jobFixture()` helper at the top
of the file returning a minimal valid `PublishJobWithDraft` (id, draftId,
scheduleId: null, contentSnapshot: "", segmentsJson: "[]",
hashtagsSnapshot: null, mediaUrlSnapshot: null, status: "queued", mode:
"manual", errorMessage: "", providerPostId: "", publishedUrl: "",
scheduledFor: null, startedAt: null, finishedAt: null, createdAt: "t",
updatedAt: "t", draftTitle: null), matching the `draftFixture` pattern
already used in `tests/views.test.ts`. Then add:

```ts
it("shows the draft title linked for a job, and a fallback for a deleted draft", () => {
  const html = renderScheduledHistoryPage({
    ...base,
    jobs: [
      { ...jobFixture(), id: "j1", draftId: "d1", draftTitle: "My post", status: "published" },
      { ...jobFixture(), id: "j2", draftId: "d2", draftTitle: null, status: "failed" }
    ]
  });
  expect(html).toContain('<a href="/drafts?draftId=d1">My post</a>');
  expect(html).toContain("(deleted draft)");
});
```

Create `tests/publish-history-draft-reference.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createTestWorker } from "./helpers/worker.js";

describe("publish history — draft reference", () => {
  it("links a publish-history row back to its draft", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','My post','body','tag','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','published','manual','t','t')`);
    const html = await (await w.get("/scheduled")).text();
    expect(html).toContain('<a href="/drafts?draftId=d1">My post</a>');
  });

  it("falls back to '(deleted draft)' when the draft no longer exists", async () => {
    const w = createTestWorker();
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','Gone','body','tag','t','t')`);
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j1','d1','body','["body"]','published','manual','t','t')`);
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/scheduled-history.test.ts tests/publish-history-draft-reference.test.ts`
Expected: FAIL — `PublishJobWithDraft` doesn't exist yet, no Draft column
rendered, `/scheduled` doesn't join drafts yet.

- [ ] **Step 3: Add `PublishJobWithDraft` to `src/types/domain.ts`**

```ts
export interface PublishJobWithDraft extends PublishJob {
  draftTitle: string | null;
}
```

- [ ] **Step 4: Update `src/ports/async-publishing.ts`**

Add `PublishJobWithDraft` to the existing type-only import from
`../types/domain.js` (`async-publishing.ts:1`), and change
`listRecentJobs(limit: number): Promise<PublishJob[]>` to
`listRecentJobs(limit: number): Promise<PublishJobWithDraft[]>`
(`async-publishing.ts:30`).

- [ ] **Step 5: Update `worker/repositories.ts`**

Add `PublishJobWithDraft` to the existing type-only import from
`../src/types/domain.js` (`repositories.ts:2`). Add a `mapJobWithDraft`
function next to `mapJob` (`repositories.ts:54-65`):

```ts
function mapJobWithDraft(row: Record<string, unknown>): PublishJobWithDraft {
  return { ...mapJob(row), draftTitle: row.draft_title != null ? String(row.draft_title) : null };
}
```

Change `listRecentJobs` (`repositories.ts:225-228`) to join and map with it:

```ts
async listRecentJobs(limit: number): Promise<PublishJobWithDraft[]> {
  const result = await this.db.prepare(`
    SELECT publish_jobs.*, drafts.title AS draft_title
    FROM publish_jobs
    LEFT JOIN drafts ON drafts.id = publish_jobs.draft_id
    ORDER BY publish_jobs.created_at DESC LIMIT ?
  `).bind(limit).all<Record<string, unknown>>();
  return result.results.map(mapJobWithDraft);
}
```

- [ ] **Step 6: Update `src/views/scheduled-history.ts`**

Change the `jobs` input field type to `PublishJobWithDraft[]`. In the
"Publish history" table, add a `<th>Draft</th>` header between Mode and
Status, and a matching `<td>` per row:

```ts
<td>${job.draftTitle ? `<a href="/drafts?draftId=${escapeHtml(job.draftId)}">${escapeHtml(job.draftTitle)}</a>` : `<span class="muted">(deleted draft)</span>`}</td>
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `npx vitest run tests/scheduled-history.test.ts tests/publish-history-draft-reference.test.ts`
Expected: PASS

- [ ] **Step 8: Run the full test suite**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/types/domain.ts src/ports/async-publishing.ts worker/repositories.ts src/views/scheduled-history.ts tests/scheduled-history.test.ts tests/publish-history-draft-reference.test.ts
git commit -m "feat: show which draft each publish-history row belongs to"
```
