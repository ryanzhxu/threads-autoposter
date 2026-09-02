# Flywheel Phase 1.5 — Operator Workflow

Date: 2026-09-02
Status: decided by Claude under delegated authority, pending operator review
Repo: `~/Developer/flywheel`, branch off `main` after phase 1 merged (021c2dc)

## 0. How this spec was decided

The operator delegated the decisions: "apply brainstorming and make decisions on
my behalf, keep merging. i'll review your changes tonight." Every question that
would normally be asked is answered here as a stated decision with its reasoning
and its cost if wrong. Section 9 lists them in one place for review.

## 1. Purpose

Phase 1 answered "how are my apps doing". This phase answers the complaint one
level up: **the work of promoting an app is spread across four screens and a
copy-paste.** It also fixes something more serious — the draft-only rule is not
in the app at all.

Two goals, in priority order:

1. Make the draft-only rule a property of the system instead of a habit.
2. Collapse the promo flow from four screens to one.

## 2. The workflow today, measured

To promote one app the operator currently:

1. `/drafts` — write or generate copy, save
2. `/links` — create a tagged short link for that product
3. Copy the short URL out of the table
4. Paste it into the draft body by hand, re-save
5. `/schedules` — attach a schedule
6. Approve it in his head, because nothing asks

Six steps, four screens, one manual copy-paste, and one safety rule with no
enforcement. Step 6 is the one that matters: `drafts` has no `approved_at`
column, so "never publish without per-post approval" is guaranteed only by
`DRY_RUN_MODE` being true and by the operator remembering.

## 3. What this phase is not

- **Not the channel model.** No `channels` table, no `publish_mode`, no
  Instagram. That stays phase 2, and this phase makes it easier by settling
  approval first.
- **Not the playbook or recommender layer.** Phases 3 and 4, unchanged.
- **Not a redesign.** Same server-rendered HTML, same CSS tokens, same classes.
  No framework, no dependency.

## 4. Domain model

Additive only. One migration, `0006_workflow.sql`.

`drafts` gains five nullable columns:

| Column | Meaning |
|---|---|
| `product_id` | which app this post promotes, FK to `products` |
| `link_id` | the tracked short link embedded in the body, FK to `links` |
| `locale` | `en`, `yue`, etc. The nine live drafts are 9 EN + 9 HK Cantonese |
| `approved_at` | ISO timestamp of the approval that authorizes ONE publish |
| `approved_by` | who approved it |

All nullable. The eighteen live campaign drafts keep working with nulls, and the
`orbit-handoff%` prefix in `generation_detail` is untouched.

## 5. Approval, and why it is consumed

**A publish job cannot be created for a draft whose `approved_at` is null.**

Enforced twice, deliberately:

- In `enqueueJob`, which throws before touching the queue.
- In a SQLite `BEFORE INSERT` trigger on `publish_jobs` that raises `ABORT`.

The trigger is the point. Spec §9.5 of the phase 1 design asked for exactly
this: "the hard rule becomes a constraint the code cannot forget." An
application check protects against today's code. A trigger protects against
next year's refactor.

**Approval is consumed on use.** When a publish job is created, `approved_at`
is cleared in the same transaction. The next publish of the same draft needs a
fresh approval.

This is a direct encoding of the operator's standing rule: *prior approval never
carries to the next post.* An approval flag that persists would quietly turn
per-post approval into per-draft approval, which is the exact failure the rule
exists to prevent.

## 6. The consequence for the live campaign — read this

The eighteen live drafts have no `approved_at`. After this migration they
**cannot publish until explicitly approved**, including via a schedule that
fires.

That is a real behaviour change on a live campaign, and it is the intended one.
It fails closed. `DRY_RUN_MODE` is currently `"true"`, so nothing is publishing
for real today, which makes this the cheapest possible moment to make the change.

Backfilling the eighteen drafts as pre-approved was considered and **rejected**:
it would manufacture an approval no human gave, in the exact system whose purpose
is to guarantee a human gave one.

A blocked publish must never be silent. `enqueueDueSchedules` catches the
approval refusal, records it against the schedule, and the home page surfaces
`N scheduled posts blocked — needs approval` with a direct approve action. A
schedule that quietly does nothing is worse than one that fails loudly.

## 7. The Composer

One page, `/compose`, replacing steps 1 through 4.

- Pick a product from the registry. Its URL becomes the link destination.
- Write the body, or generate it with the existing Gemini path (unchanged).
- A "create a tracked link" checkbox, on by default. On save the app creates the
  short link, appends it to the body, and stores `link_id` — the copy-paste step
  disappears.
- UTM values default from the product: `utm_source=threads`,
  `utm_medium=social`, `utm_campaign=<product slug>`.
- Live segment preview using the existing `splitThreadSegments`, so the operator
  sees the actual thread before saving.
- Locale selector, defaulting to `en`.

Saving produces a normal draft. Nothing about this page publishes anything.

## 8. The home page becomes a worklist

`GET /` stops being a statistics page and becomes the thing the operator opens
first. Four blocks, in order of what demands action:

1. **Needs approval** — drafts with a body and no `approved_at`, each with an
   Approve button. Blocked schedules surface here.
2. **Approved and scheduled** — what will go out, and when.
3. **Recently published** — with click counts joined from `link_clicks`, so the
   loop closes on the page where the work starts.
4. **Traffic** — the phase 1 tiles, kept, moved below the action items.

## 9. Decisions made under delegation

| Decision | Choice | Cost if wrong |
|---|---|---|
| Approval persistence | Consumed on publish, never carries | An extra click per post. Reversible in one line. |
| The eighteen live drafts | Not backfilled as approved | Operator approves each once before it can go out |
| Enforcement | App check AND a DB trigger | A trigger is harder to change later; that is the intent |
| Blocked schedules | Fail loudly, surface on home | None. The alternative is silent failure. |
| Scope | No channel model, Threads only | Phase 2 unchanged, and easier for this landing first |
| Home page | Becomes a worklist, traffic moves down | Traffic is one scroll further away |
| Tracked link | On by default in the composer | Operator unticks it for a post with no link |

## 10. Testing

The route-test harness built immediately before this phase makes all of it
testable, which is why it was built first.

- The trigger is tested directly: inserting a `publish_jobs` row for an
  unapproved draft must raise.
- Approval consumption is tested: publish once, confirm `approved_at` is null
  after, confirm a second publish is refused.
- The composer's link creation is tested end to end through the harness.
- A regression test asserts the eighteen `orbit-handoff%` drafts still exist and
  are still readable after migration `0006`.
- The existing draft-only harness test — every route exercised, publish queue
  still empty — keeps running.

## 11. Phases after this

Unchanged from the phase 1 design: 2 channels and assisted publishing, 3
playbooks and scoring, 4 the recommender skill pack, 5 remaining channels. This
phase slots between 1 and 2 and removes work from 2 by settling approval early.
