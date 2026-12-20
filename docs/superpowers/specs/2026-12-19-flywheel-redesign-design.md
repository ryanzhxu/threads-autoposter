# Flywheel redesign — IA cut, Threads-style preview, auto-discovered apps — design

## Intent and why

Ryan finds the current dashboard "has a lot but actually not" — visually busy
(warm cream/terracotta gradient theme, 10-item top nav) but not functionally
focused — and wants an app that's very intuitive to use. Two concrete pain
points drove this: (1) approving a draft today only shows a bolded title plus
a 180-character truncated snippet, not what the post will actually look like
once published, so he wants a real "mock Threads post" preview before
approving; (2) the rest of the app accumulated surface area (Overview,
Compose, Traffic, Products, Links, Drafts, Schedules, History, Settings,
Engagement) that doesn't match the four things he actually uses day to day.

Separately, in the same conversation, Ryan asked whether traffic metrics
could be inflated by the team's own debug/QA work. Confirmed partially true
(Cloudflare zone analytics have no bot-score or dev-IP filtering) and scoped
as a follow-up fix — see Non-goals.

Design exploration happened in FigCraft
(`docs/flywheel-needs-approval-theme-options.figcraft`) across three visual
directions (Threads Native, Soft Studio, Warm Editorial Simplified). Ryan
picked **Theme A — Threads Native** (black/white, pill buttons, system sans),
then asked for every page and feature mocked in that theme, which is complete
across 4 pages of that file.

## Goals

- Cut the primary nav to exactly four views: **Needs approval**,
  **Scheduled & history**, **Deployed apps**, **Traffic**.
- Replace the Needs Approval row (title + 180-char snippet) entirely with a
  Threads-post-style mock card: generic placeholder avatar/handle, a
  "PREVIEW · not yet posted" marker, the full drafted body (not truncated),
  hashtags, a "posts as an N-part thread" note when `splitThreadSegments`
  produces more than one segment, and Approve/Edit/Reject actions.
- Merge Schedules + History into one "Scheduled & history" view (scheduled
  list on top, history list below).
- Replace the manually-maintained Products registry with an auto-discovered
  "Deployed apps" list (Cloudflare Workers + Pages, confirmed sufficient —
  see Constraints), with a "Rescan" action instead of an add-a-product form.
- Keep Traffic, but key it off the auto-discovered app list instead of
  manually-added Products.
- Move Compose, Settings, Engagement, and Links to secondary/tucked-away
  pages (a small footer link row in the sidebar, not primary nav) —
  functionality unchanged, just demoted from primary nav.
- Re-theme the whole app — every page, not just the dashboard — to the
  Theme A visual language from the FigCraft mockups.

## Non-goals

- The traffic-accuracy fix (bot-score/dev-IP filtering on Cloudflare
  analytics) — real, scoped, tracked as a separate follow-up once
  `CF_API_TOKEN` is available locally to test against the actual GraphQL
  schema. Not part of this redesign's implementation.
- Changing the Threads OAuth flow, the publish/dry-run pipeline, or
  `splitThreadSegments` content logic — reused as-is.
- Showing the real connected Threads account's name/avatar on the mock post
  card — explicitly decided as a generic placeholder, confirmed with Ryan,
  since the point is reviewing content, not identity.
- Building a full design-system/component library — this is a
  server-rendered HTML app (`src/views/*.ts` + `src/public/styles/app.css`);
  the redesign stays within that pattern.

## Anti-goals (failure even if it technically ships)

- A "Needs approval" card that still requires opening the draft elsewhere to
  see what it actually says.
- A "Deployed apps" page that still has a manual add form, or that silently
  misses an app Cloudflare actually has.
- A redesign that only touches the Overview page, leaving the other
  pages in the old cream/terracotta theme — explicitly in scope: "all pages
  — the entire app."
- Losing any existing functionality (draft generation, link tracking, OAuth,
  engagement stats) just because it moved to a secondary page.

## Constraints established this session (don't re-derive)

- Current nav/pages, verified in `src/views/render.ts` and `worker/app.ts`:
  Overview (`renderDashboardPage`), Compose (`compose.ts`), Traffic
  (`traffic.ts`), Products (`renderProductsPage`, manual add via
  `POST /products`), Links (`renderLinksPage`, manual add via `POST /links`),
  Drafts (`renderDraftsPage`), Schedules (`renderSchedulesPage`), History
  (`renderHistoryPage`), Settings (`renderSettingsPage`), Engagement
  (`engagement.ts`).
- Needs Approval today: `src/views/render.ts:146-163` — title plus
  `draft.body.slice(0, 180)`, no hashtags, no thread-segment awareness.
- A thread preview already exists, but only on the Drafts page and only as
  plain numbered-segment text (`src/views/render.ts:286-300`), not styled
  like a real post — this redesign's mock card supersedes it for the
  approval flow; the plain preview can stay on the (now secondary)
  Compose/Draft editor.
- `Draft` has no media/image field; `PublishJob.mediaUrlSnapshot` exists but
  drafts themselves are text and hashtags only (`src/types/domain.ts`) — the
  mock card doesn't need an image slot.
- Products today are purely manual (`worker/app.ts:727-773`,
  `TrafficRepository.listProducts`) — slug/name/url/positioning/locales, no
  deploy-source concept at all. "Deployed apps" is new functionality, not a
  reskin of an existing table.
- Current theme: `src/public/styles/app.css` — warm cream/terracotta serif
  (`--bg:#f2efe8`, `--accent:#c85c2c`, Iowan Old Style serif, gradient hero,
  drop shadows). Theme A replaces this with black/white, Helvetica Neue
  (system sans), pill-shaped buttons, flat cards with thin borders instead of
  shadows/gradients — exact values taken from the FigCraft mockups.
- FigCraft mockups (approved, Theme A):
  `docs/flywheel-needs-approval-theme-options.figcraft` — 4 pages: theme
  comparison, "Theme A — Full app" (4 primary views), "Theme A — Secondary
  pages" (Compose/Settings/Engagement/Links), "Theme A — States & detail
  views" (empty state, deployed-app detail drill-down).
- **Auto-scan feasibility: confirmed live, Cloudflare-only.** Spiked for real
  against the account's actual `CF_API_TOKEN` (a Cloudflare "master" account
  token, broader than the Zone→Analytics→Read scope used by the existing
  traffic poller): `GET /accounts/{id}/workers/scripts` returns every
  deployed Worker (20 found, including this app itself) with `modified_on`;
  `GET /accounts/{id}/pages/projects` returns every Pages project (4 found,
  e.g. `playorbit` → quirky.gg) with live `domains` and
  `latest_deployment.latest_stage.status`. Together these cover every app
  Ryan has actually shipped. **Ryan's call: drop GitHub entirely** — no
  `GITHUB_TOKEN` needed, no GitHub API involved. (The copied GitHub token
  also turned out to be invalid — `401 Bad credentials` — moot now that
  GitHub is out of scope.)
- **`hashtags` no longer means inline hashtags.** Commit `64dd183` (same
  branch, immediately before this design session) made Meta's `topic_tag`
  required on every publish and repurposed the `hashtags`/`hashtagsSnapshot`
  field to carry it: `enqueueJob` now calls
  `splitThreadSegments(draft.body, "")` (`worker/app.ts:118`, empty string —
  "tag now rides on topic_tag, not the text"), and `processJob` passes
  `hashtags` straight into `publishThread(...)` as `topicTag`
  (`worker/app.ts:231-233`), which `worker/threads.ts` now requires to be
  non-empty and treats as **one** single tag (≤50 chars, no `.`/`&`) — not a
  list of inline hashtags. A mock card that segments with `draft.hashtags`
  or renders it as hashtag chips would preview something different from what
  actually publishes, directly undermining this redesign's core goal. Caught
  by a builder-check review pass; see Decided design below for the fix.

## Decided design

### Needs approval

- A server-rendered mock post card per draft, replacing the current row
  entirely (`renderDashboardPage`'s `needsApproval` block).
- Shows: placeholder avatar (gray circle), `@yourbrand` placeholder handle,
  "Preview · not yet posted", a "PREVIEW" pill, the full `draft.body` (no
  truncation), a "Posts as an N-part thread" note when
  `splitThreadSegments(draft.body, "").length > 1` — segmented with an empty
  string to match what `enqueueJob` actually sends, not `draft.hashtags`.
- `draft.hashtags` is rendered as a single **"Posts to topic: X"** label, not
  hashtag chips — it is Threads' one required community tag now, not a list
  of inline hashtags (see Constraints: `64dd183`).
- **Approve is blocked when `draft.hashtags` is empty or blank**, with a
  clear inline message, since `publishThread` now hard-fails on an empty
  topic tag — this check belongs next to the existing approval route, not
  only inside `publishThread`, so it's caught at review time instead of at
  publish time.
- **Reject** hard-deletes the draft, reusing the existing
  `/drafts/:id/delete` route — no new rejected state or migration.
- Approve, Edit, and (new) Reject actions on every card.
- Empty state: centered "Nothing waiting. All clear." with a "Compose a
  draft" link to the (now secondary) Compose page.

### Scheduled & history

- One page, two sections: "Scheduled" (today's `renderSchedulesPage`
  content — title, next run time, recurrence) and "History" (today's
  `renderHistoryPage` content — status pill, timestamp, clicks/error) — same
  underlying data and queries, rendered on one page instead of two nav
  items.

### Deployed apps (new)

- Replaces the Products page and its manual add form.
- Data source: Cloudflare only, via the Cloudflare REST API (not the
  existing GraphQL Analytics client in `worker/traffic/cloudflare.ts`,
  which is a different API) —
  `GET /accounts/{account_id}/workers/scripts` and
  `GET /accounts/{account_id}/pages/projects`, both confirmed working
  against the real account during the spike.
- List view: app name, URL (Pages: from `domains`; Workers: no URL unless
  one is already known — a call for the builder, e.g. `workers.dev` subdomain
  or leave blank), source badge (Cloudflare Worker / Cloudflare Pages),
  live/building/failed status (Pages: `latest_deployment.latest_stage.status`;
  Workers: no per-deploy status from this endpoint — presence plus
  `modified_on` is the only signal available, treat as "Live" if present),
  last-deploy time (`modified_on` for Workers, `latest_deployment`'s
  timestamp for Pages), and a "Synced Xm ago · Rescan" control.
- Detail view (click into an app): stats (pageviews 7d — reuse the existing
  Cloudflare Zone Analytics client if the app has a known zone/host, else
  "No data"), deploy count, source. "Recent deploys" beyond the single
  latest one shown in the list needs the separate
  `GET /accounts/{id}/workers/scripts/{name}/deployments` endpoint (Workers)
  or `GET /accounts/{id}/pages/projects/{name}/deployments` (Pages) — not
  spiked yet; a reasonable first cut can show just the latest deploy and
  treat a fuller history as a later enhancement.
- No GitHub involved anywhere in this feature.

### Sequencing

- The auto-scan spike has run and confirmed Cloudflare alone is sufficient
  — this feature, and the rest of the redesign, is unblocked and ready to
  plan and build.
- The repo's merge policy deploys automatically on every merge to main
  (`64dd183`, no staging gate) — the implementation plan must sequence work
  into PRs that are each independently safe to be live in production, not
  one atomic PR covering the whole redesign.

### Traffic

- Same metrics and layout as today's `renderTrafficPage`, re-themed, keyed
  off the Deployed Apps list instead of the manually-added Products table
  once that list exists.

### Secondary pages (Compose, Settings, Engagement, Links)

- Functionality unchanged — same forms, same routes.
- Moved out of primary nav into a small "Compose · Settings · Engagement ·
  Links" text row at the bottom of the sidebar, each linking to its existing
  page, re-themed to match.
- Each secondary page gets a "Back to Needs approval" link at the top (new,
  minor addition) since there's no longer a persistent nav entry pointing
  back.

### Visual theme (all pages)

- Replace `src/public/styles/app.css`'s palette and typography with Theme A:
  white background, black/white high-contrast UI, pill-shaped buttons and
  nav items, thin `#E5E5E5` borders instead of shadows/gradients, Helvetica
  Neue (system sans) instead of the serif, Menlo/mono for timestamps and
  short URLs — exact values taken from the FigCraft mockups.
- The sidebar becomes a persistent left column (240px) instead of today's
  top nav bar; four primary items, active item filled black.

## What's left to the builder

- Exact CSS variable values and any small spacing adjustments beyond what's
  in the FigCraft file — use the mockups as the source of truth, not this
  doc's prose.
- Whether "Scheduled & history" needs new D1 queries or can be served from
  existing `schedules`/`publish_jobs` tables as-is — informed by
  `worker/repositories.ts`.
- Whether "Deployed apps" caches the Cloudflare scan result in D1 (so
  "Synced Xm ago" means something and the page doesn't hit the Cloudflare
  API on every load) or queries live each time with short-lived in-memory
  caching — a call for the implementation plan.
- Whether to spike the deployments-history endpoints
  (`.../workers/scripts/{name}/deployments`,
  `.../pages/projects/{name}/deployments`) for the detail view's "Recent
  deploys" list now or ship the single-latest-deploy version first and
  revisit — reasonable default: ship latest-deploy-only first, it's already
  proven, and treat full history as a follow-up.
- Exact route for the new empty-topic-tag Approve guard (new check inside
  the existing approve route vs. a new validation layer) — Reject reuses
  `/drafts/:id/delete` as decided above; Edit's exact target route is the
  builder's call.
- Whether Drafts (`/drafts`, the generation/editor page with its plain
  thread-segment preview) stays its own unlisted-but-reachable route or
  folds into Compose — reasonable default: keep it as-is, unlisted in both
  primary and secondary nav, reachable from the Needs Approval card's Edit
  action and existing internal redirects, since dozens of routes in
  `worker/app.ts` already target `/drafts?draftId=...` and folding it into
  Compose is nontrivial route surgery not asked for.
- PR sequencing/landing order for the staged rollout (Sequencing) — a call
  for the implementation plan.
