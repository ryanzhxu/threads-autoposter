# Draft lifecycle visibility — approved queue, failure signal, history reference — design

## Intent and why

Ryan approved a post and asked "what's next?" — the answer turned out to be
"nothing, unless it already has a schedule," because an approved draft drops
off the "Needs approval" dashboard the moment it's approved
(`worker/app.ts:761`, excluded once `approvedAt` is set) and there is no page
anywhere that shows "approved, waiting to be scheduled or published."

Asked to check for other places with the same pattern — a state change the
backend tracks but the UI never surfaces, leaving the operator with no visible
next step — an audit turned up two more real gaps (failed publishes, and
publish history with no draft reference) plus two items that, on closer
reading of the code and of the prior
`docs/superpowers/specs/2026-12-19-flywheel-redesign-design.md` redesign, turn
out to already be handled and are **not** part of this work (see Non-goals).

## Goals

1. **Approved, awaiting schedule.** A new section on the dashboard listing
   drafts that are approved (`approvedAt` is set) but haven't consumed that
   approval yet, with "Publish now" and a pointer to create a schedule.
2. **Failed-publish signal.** When a draft's most recent publish job failed,
   and the draft has re-entered "Needs approval" as a result, its card says
   so and shows the error — instead of looking identical to a draft that's
   never been attempted.
3. **Publish history references the post.** The "Publish history" table on
   `/scheduled` gets a Draft column (title + link, like the "Scheduled" table
   above it already has), so a failed/simulated/published row can be traced
   back to what it was.

## Non-goals

- **Reject hard-deletes the draft.** This looked like a gap (silent,
  irreversible, no audit trail) but it's an explicit decision from the
  2026-12-19 redesign doc: "Reject hard-deletes the draft, reusing the
  existing `/drafts/:id/delete` route — no new rejected state or migration."
  Not revisited here — raise it separately if it should change.
- **`blocked_publishes` orphan rows on delete.** The audit flagged this, but
  `blocked_publishes.draft_id` is `ON DELETE CASCADE` and `PRAGMA foreign_keys
  = ON` is set globally (`migrations/0009_blocked.sql:8`,
  `migrations/0001_initial.sql:1`) — deleting a draft already removes its
  blocked-publish rows. No code change needed; the audit was wrong on this
  one.
- **Empty-body drafts absent from the dashboard worklist.** Already covered:
  `needsApproval` requires `d.body.trim()` (`worker/app.ts:761`) on purpose —
  an empty draft isn't ready for review yet, and it's still visible on
  `/drafts` with a plain "draft" status pill. Not a gap.
- **`geo_signals` has no in-app page.** By design — the code comment at
  `worker/app.ts:443-446` says it "exists to be looked at, not acted on
  automatically" for an external consumer. Out of scope.
- Changing what "approved" means, the single-use approval rule, or the
  publish/dry-run pipeline — reused as-is.

## Anti-goals (failure even if it technically ships)

- An "Approved, awaiting schedule" section that still requires opening
  `/drafts` or `/scheduled` to find out a draft is sitting there approved.
- A failed-publish signal that shows the raw/internal error only on a
  different page than where the operator is asked to re-approve.
- A new query that double-counts or misses jobs because it doesn't account
  for approval being single-use (see Constraints below — this bit the
  original `needsApproval` filter once already).

## Constraints established this session (don't re-derive)

- Approval is single-use: `enqueueJob` calls `consumeApproval` synchronously
  right after creating the `publish_jobs` row (`worker/app.ts:264-280`), long
  before the job actually runs. So **`approvedAt IS NOT NULL` already means
  "approved and not yet consumed by any job"** — no need to join
  `publish_jobs` to find "approved, awaiting schedule" drafts.
- The existing `needsApproval` filter excludes a draft once it has ever had a
  `published`/`simulated` job (`settledDraftIds`, `worker/app.ts:754-761`) —
  it does **not** exclude drafts whose latest job `failed`. That's correct
  for re-review, but it's also why a failed draft reappears looking exactly
  like a fresh one.
- `D1DraftRepository.revokeApproval` (`worker/repositories.ts:112-117`)
  exists and is only called internally via `consumeApproval` today — there
  is no route that lets an operator manually un-approve a draft. Not needed
  for this work (see What's left to the builder), but it's there if wanted
  later.
- `PublishJob.draftId` exists on every job row (`worker/repositories.ts:54-64`,
  `mapJob`); `listRecentJobs` (`worker/repositories.ts:225-228`) currently
  selects `publish_jobs` alone with no join, same gap the "Scheduled" table
  already solved for schedules (`listSchedules` joins `drafts.title`,
  `worker/repositories.ts:129-132`).
- A draft can be deleted (via Reject or the Drafts page's Delete button)
  after it already has publish history, and the FK cascade
  (`migrations/0001_initial.sql:75`) deletes its `publish_jobs` rows too —
  so a joined draft title can legitimately be gone. Render "(deleted draft)"
  rather than erroring or showing a blank cell.

## Decided design

### 1. Approved, awaiting schedule (dashboard)

- New `needsApprovalSection`-style collapsible block on `renderDashboardPage`,
  placed directly below "Needs approval", titled **"Approved — awaiting
  schedule"**.
- Query: `allDrafts.filter(d => d.approvedAt && !scheduledDraftIds.has(d.id))`,
  where `scheduledDraftIds` comes from `allSchedules.filter(s => s.isActive)`
  — both already loaded in the same `Promise.all` on this route
  (`worker/app.ts:719-724`, `:783`), no new repository method needed.
  **Builder's call, settled here:** approving a draft and creating a
  schedule for it are independent actions (`createSchedule` never touches
  `approvedAt`), so without this exclusion a draft that's already scheduled
  would keep appearing in this section telling the operator to do the thing
  they already did — reproducing the exact "no visible next step" problem
  this section exists to fix, just one step later. Excluding anything with
  an active schedule is correct per this doc's own anti-goals.
- Each card reuses the existing post-preview look (avatar/handle/body/topic
  tag) but swaps the action row: **Publish now** (existing
  `/drafts/:id/publish-now` route) and a plain-text pointer — *"Create a
  schedule for this on Scheduled & history"* linking to `/scheduled`. No
  Approve/Reject buttons (already approved; Reject reusing hard-delete on an
  approved draft is unchanged/available from `/drafts` if truly needed).
- Hidden entirely when empty, same pattern as the existing empty-state
  handling for "Needs approval".

### 2. Failed-publish signal (dashboard, "Needs approval" cards)

- One new query alongside the existing `settledDraftIds` one: for each
  draft, its most recent `publish_jobs` row's `status` and `error_message`
  (latest by `created_at` per `draft_id`).
- A draft only gets the failed badge if its **latest** job is `failed` — a
  draft that failed once and later published successfully must not show it
  (already-settled drafts are excluded from `needsApproval` anyway, so this
  only matters for drafts currently in the list).
- Rendered as a red pill on the card, same visual pattern as the existing
  `"a schedule fired and was blocked"` pill
  (`src/views/render.ts:197`): *"Last publish attempt failed — \<error
  message\>"*.

### 3. Publish history shows the draft (`/scheduled` page)

- `listRecentJobs` gets a `LEFT JOIN drafts ON drafts.id = publish_jobs.draft_id`
  and returns the draft title alongside each job (mirroring
  `listSchedules`'s existing join pattern), nullable to handle a deleted
  draft.
- `renderScheduledHistoryPage`'s "Publish history" table gets a **Draft**
  column between Mode and Status: title linking to `/drafts?draftId=...`
  when the draft still exists, plain text *"(deleted draft)"* when it
  doesn't.

## What's left to the builder

- Exact SQL for "latest job per draft" (correlated subquery vs. window
  function vs. a small in-memory reduce over `listRecentJobs`'s existing
  result) — whichever matches the existing style in `repositories.ts` best.
- Whether the new dashboard section needs its own repository method or can
  reuse `allDrafts` already loaded in the `/` route handler — constraints
  above suggest the latter is enough.
- Exact wording/placement tweaks to match the existing card and pill style —
  use `src/views/render.ts`'s current patterns as the source of truth over
  this doc's prose.
- Whether to add a manual "un-approve" action using the already-existing
  `revokeApproval` repository method — flagged as available but not
  requested; skip unless it comes up again.
