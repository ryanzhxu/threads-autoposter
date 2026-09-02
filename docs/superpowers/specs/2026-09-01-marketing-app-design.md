# Flywheel — Design

Date: 2026-09-01
Status: approved for planning
Repo: `~/Developer/flywheel`, renamed from `threads-autoposter` and grown in place

## 1. Purpose

Turn a single-channel Threads autoposter into a marketing system for a portfolio
of apps. The system answers one question repeatedly: **what is the best way to
promote app X right now?** It then helps execute the answer and measures whether
the answer was correct.

Three capabilities, in dependency order:

1. Monitor traffic for every app in the portfolio.
2. Prepare, schedule, and record promotion across several channels.
3. Recommend the next tactic, scored against the results of past tactics.

## 2. Decisions already made

| Decision | Choice |
|---|---|
| Ambition | Closed loop: brain, execution, and measurement |
| Form factor | Hybrid. Claude Code skills judge, the app holds state |
| Codebase | Grow the existing repo in place. No new repo |
| Channels, target set | Threads, Instagram, Reddit, Hacker News, Product Hunt, Xiaohongshu, TikTok |
| Autonomy | Draft only, on every channel, with per-post approval |
| Traffic data | Cloudflare Analytics API plus per-app stats endpoints |
| Registry scope | Quirky only at first, schema built for many |
| Project name | `flywheel`. Partial rename, see section 11 |

## 3. The hybrid boundary

One rule governs the split:

> **The app never makes a judgment call. The skills never hold state.**

**The app** (Cloudflare Worker plus D1) owns the database, the cron, the publish
queue, the channel publishers, the link redirect, the traffic pollers, a
token-authed JSON API at `/api/v1/*`, and the dashboard.

**The skill pack** (`.claude/skills/`) owns research, playbook authoring, copy
generation, and the recommender. It reads and writes through `/api/v1/*`.

This is already how the work happens. The live Quirky copy in
`quirky-promo/threads-handoff/posts.json` was written with the
`social-post-research` skill, not by the in-app generator. The design makes the
existing practice official.

`gemini-service` stays as an in-app fallback so the dashboard works without a
terminal. That is the one deliberate exception to the rule.

## 4. Channel reality

Automation is not uniform. The difference is data in the `channels` table, not
branches in code.

| Channel | Publish | Metrics |
|---|---|---|
| Threads | API. Working today | Insights API |
| Instagram | Graph API, Business account, existing Meta app | Insights API |
| Reddit | API. Subreddit anti-promotion norms are the real limit | API |
| TikTok | Content Posting API. Unaudited apps reach the inbox only | API after audit |
| Hacker News | No write API. Manual, one shot | None |
| Product Hunt | Launches are scheduled on the site | Partial |
| Xiaohongshu | No open posting API | None |

`publish_mode` is therefore `api` or `assisted`. Assisted channels reuse the
existing queue and history screens through two extra job statuses, rather than a
parallel task system.

## 5. Domain model

Additive only. No renames, no drops.

### Above — what is marketed and why

- `products` — one row per app. Slug, name, URL, status, positioning, ICP,
  locales, asset path.
- `campaigns` — a product, a goal, a target value, a deadline.
- `playbooks` — a reusable tactic. See section 7.
- `plays` — one playbook instantiated in one campaign on one channel, with a
  stated hypothesis.

### Middle — what gets posted

- `channels` — platform, account handle, `publish_mode`, `connection_id`,
  config.
- `drafts` — gains nullable `play_id`, `locale`, `link_id`, `channel_id`. The
  nine live Quirky drafts keep working with those columns null. The
  `orbit-handoff%` prefix in `generation_detail` is unchanged, because tooling
  matches on it.
- `publish_jobs` — gains nullable `channel_id` and two statuses:
  `awaiting_manual` and `manually_completed`.

### Below — what happened

- `links` — short code, product, content item, destination, UTM values.
- `link_clicks` — one row per redirect, with referrer and timestamp.
- `traffic_sources` — one or more per product. `kind` is `cloudflare_zone` or
  `app_endpoint`.
- `traffic_daily` — `(product_id, date, metric, value, source)`. Primary key on
  `(product_id, date, metric)`.
- `outcomes` — a metric value on a content item, tagged `platform_api`, `site`,
  or `manual`.

`playbooks` joins to `outcomes` through `plays`. That join is what lets a tactic
accumulate evidence across every post that ran it.

`geo_signals` (migration `0003`) is the prototype of the `app_endpoint` tier. It
already polls `quirky.gg/api/geo-top` daily for opens and plays. `traffic_daily`
generalizes it. Keep `geo_signals` until its data is migrated.

## 6. Traffic dashboard

Two tiers that own **different metrics**.

**Cloudflare owns traffic metrics.** Visits, unique visitors, pageviews,
referrers, top paths, country. Pulled from the GraphQL Analytics API per zone.
No change to any app repo. Most of the portfolio already qualifies: `quirky` is
Cloudflare Pages, `position-lens` and `personal-site` are Workers.

**App endpoints own product metrics.** Signups, plays, session depth, returning
users. Cloudflare cannot see these, because a game start is only a request to a
path.

**Neither tier reports a metric the other owns.** A metric-ownership map in code
rejects a write from the wrong tier. Without it the dashboard shows two
different visitor counts and stops being believed.

Storing daily rollups in D1 also outlives Cloudflare's free-plan retention of
roughly one month, so long-range comparison stays possible.

### App endpoint contract

One fixed shape, implemented once per app. Adding an app is then a handler plus
a row, not a bespoke integration.

```
GET https://<app>/_marketing/stats?since=2026-08-01
Authorization: Bearer <per-source token>

{ "product": "quirky",
  "days": [ { "date": "2026-08-31",
              "metrics": { "signups": 12, "plays": 340 },
              "by_attribution": { "mkt_a1b2": { "signups": 3 } } } ] }
```

`by_attribution` is keyed by short-link code, passed through as a UTM value. It
closes the chain from post to signup.

### Polling rules

- Poll hourly from the existing cron. Always re-fetch today and yesterday, and
  upsert. Late data corrects itself and a missed run heals on the next one.
- A failed poll must never render as zero. Store `last_error` per source and
  mark the gap on the chart. Otherwise a broken integration is indistinguishable
  from a dead day.
- One source failing must not block the others.

## 7. Playbooks and the recommender

A playbook carries: `platform`, `goal`, `prerequisites`, `asset_spec`,
`cadence`, `copy_guidance`, `effort`, `risk`, `prior_band`, `source_notes`,
`status`.

The layer exists to make learning tractable at low volume. Scoring individual
posts means n=1 and pure noise. Scoring a playbook pools every run, so a daily
Threads tactic reaches n=20 in three weeks.

The recommender is a skill. Given a product, a goal, and a time budget it:

1. Selects playbooks matching the goal, dropping any whose prerequisites fail.
2. Reads each measured score, falling back to `prior_band` where n is low.
3. Ranks by expected result **per unit of the operator's effort**.
4. Returns a ranked short list with reasoning, and offers to instantiate the top
   entry as a `play`.

Two constraints on its output:

- **It always reports n and confidence.** At low n it must say the ranking is
  mostly a research prior. A prior presented as a measurement is a defect.
- **Effort is a ranking input, not a footnote.** A ranker that ignores operator
  time always recommends the one-shot launch, which is useless advice.

## 8. Measurement loop

Three signals, joined on the content item.

- **Clicks**, from the tagged short link. Universal. The only signal available
  for Hacker News and Xiaohongshu.
- **Platform engagement**. Threads, Instagram, and Reddit only.
- **Downstream outcomes**, from the app endpoint tier.

Scores use a rolling window so old results decay instead of anchoring the
ranking.

Stated limits: no cross-device attribution, no view-through, and for Hacker
News, Product Hunt, and Xiaohongshu only clicks plus hand-entered results.

## 9. Migration and safety

1. **Commit the untracked Cloudflare migration first.** `worker/`,
   `wrangler.jsonc`, `migrations/`, and `src/ports/` are untracked. Nothing else
   starts until they are in git. Do not push to `main` without first handling
   Render, which has `autoDeploy: true`.
2. **Retire Render before the first new table.** Two instances writing separate
   SQLite files would corrupt the outcome record. Render also cannot hold an
   OAuth token across restarts, so it is already unusable.
3. **Every schema change is additive.** New tables plus nullable columns.
4. **Backfill the nine live Quirky drafts** into a product row and a retroactive
   play, so existing history becomes the recommender's first data.
5. **Encode draft-only in the schema.** A publish job cannot be created for a
   content item without `approved_at` and `approved_by`. The hard rule becomes a
   constraint the code cannot forget.

D1 note: `wrangler d1 execute --remote --file=` fails with authentication error
10000. Use `--command "$(cat file.sql)"`.

## 10. Testing

Building on the existing `vitest` setup in `tests/`.

- Unit tests for pure logic: playbook scoring, prerequisite evaluation,
  metric-ownership rejection, short-code generation, the attribution join.
- Contract tests for both pollers against recorded fixtures, so a Cloudflare
  GraphQL shape change fails a test instead of silently zeroing a chart.
- A migration test against a copy of the live D1 schema, asserting the nine
  drafts survive and still publish.
- Dry-run stays the default for every new channel.

## 11. Open items

External setup, none of which blocks phase 1:

- Cloudflare API token with `Analytics:Read`.
- Instagram Business account linked to the existing Meta app, plus app review
  for `content_publish`.
- Reddit script-app registration.

**Project name.** `flywheel`, chosen 2026-09-01. It names the mechanism the
design is built around: post, measure, learn, post better.

The rename is deliberately partial. The folder, the git repo, and
`package.json` become `flywheel`. The Worker name, the D1 `database_name`, and
the queue names stay `threads-autoposter`, for three reasons:

- Renaming the Worker deploys a **second** Worker. The old one keeps its
  one-minute cron against the same D1, so both publish and the live account gets
  duplicate posts.
- The Worker name sets the `workers.dev` URL, which is registered inside the
  Meta app as `THREADS_REDIRECT_URI`. Renaming breaks OAuth until the callback
  is re-registered and all four secrets are set on the new Worker.
- Cloudflare cannot rename a D1 database or a queue. `database_name` is
  cosmetic anyway, since `database_id` is what binds.

The permanent fix is a custom domain once phase 1 ships. That makes the Worker's
internal name invisible and survives any future rename.

## 12. Phases

Each phase is usable on its own.

1. **Portfolio traffic dashboard and attribution spine.** `products`,
   `traffic_sources`, `traffic_daily`, both pollers, the dashboard, tagged short
   links. Delivers "how are my apps doing" before any marketing feature exists.
2. **Channel model and assisted-manual publishing.** `channels`, the two new job
   statuses, the approval constraint. Threads keeps running untouched. Add
   Instagram, which reuses the existing Meta app.
3. **Playbook library and scoring.** `playbooks`, `plays`, `campaigns`,
   `outcomes`. Seed from research and backfill Quirky history.
4. **The recommender skill pack.** `/api/v1/*` plus the skills that consume it.
5. **Remaining channels.** Reddit API, TikTok, Xiaohongshu assisted.

**Planning scope.** Only phase 1 goes into the first implementation plan. Each
later phase gets its own plan, written after the phase before it ships.
