# Flywheel Phase 1 — Operator Handoff

Phase 1 is code-complete and verified locally: 116 tests pass, both
`tsc --noEmit` checks are clean, and every page route returns 200 against
`wrangler dev --local`. Nothing has been deployed and no Cloudflare credential
exists on this machine, so the remaining steps are yours to run.

## 1. What shipped

Phase 1 turns the single-app Threads poster into a small marketing system for
a portfolio of apps. It adds a products registry, pulls traffic from two
separate tiers that each own different metrics, gives every dashboard chart a
way to say "no data" instead of lying with a zero, adds tagged short links so
non-platform channels (Hacker News, Xiaohongshu) can still be measured by
clicks, and removes the duplicate Render deployment that was running
alongside the Worker.

- **Products registry.** `products` table plus a `/products` page. Quirky is
  seeded as the first row.
- **Dual-tier traffic ingest.** Cloudflare Analytics (`cloudflare_zone`) owns
  pageviews/unique visitors/requests. App endpoints (`app_endpoint`) own
  signups/plays/sessions/returning users. A metric-ownership map rejects a
  write from the wrong tier, so the dashboard cannot show two different
  answers for the same number.
- **Traffic dashboard with gap-aware sparklines.** `/traffic` renders daily
  rollups from `traffic_daily`. A failed poll is stored as `last_error`, not
  as a zero, and the chart marks the gap instead of drawing a fake dip.
- **Tagged short links with click attribution.** `/links` creates short codes
  that redirect and record a click (`links`, `link_clicks`). This is the only
  measurement signal for channels with no analytics of their own.
- **Render retired.** The Express half and `render.yaml` are deleted from this
  repo. The live Render service still needs to be suspended by hand — see
  step 1 below.

## Read this before running any command below

**Do not rename the Worker, the D1 database, or either queue.** They stay
`threads-autoposter` on purpose. Only `vars.APP_NAME` was changed, to
`"Flywheel"` — that is a display string, nothing else.

- The Worker `name`, the D1 `database_name`, and both queue names
  (`threads-autoposter-publish`, `threads-autoposter-publish-dlq`) are
  deliberately still `threads-autoposter`. This is not a rename someone
  forgot to finish. Do not change them.
- Renaming the Worker does not rename anything. It deploys a **second**
  Worker. The old one keeps its one-minute cron running against the same D1,
  so both Workers publish, and the live @quirky.gg account gets duplicate
  posts. That would also breach the operator's standing draft-only rule.
- The Worker name also sets the workers.dev URL, which is registered inside
  the Meta app as `THREADS_REDIRECT_URI`. Renaming breaks Threads OAuth until
  the callback is re-registered and all four secrets are set on the new
  Worker.
- Cloudflare cannot rename a D1 database or a queue at all. `database_name` is
  cosmetic anyway — `database_id` is what actually binds.
- The permanent fix, if the `threads-autoposter` name bothers you, is a
  custom domain. That makes the Worker's internal name invisible and survives
  any future rename.

## 2. What you must do, in order

Run these from the repo root, on this branch (`phase-1-traffic`), after
reading each step fully before running its command.

### Step 1 — Suspend the Render service

In the Render dashboard, suspend the service named `threads-autoposter`.

This is not optional and it is not just cleanup. The Render service is a full
second copy of this app, with its own SQLite file and its own 20-second
publish loop. Left running alongside the Worker, it would poll and possibly
publish independently of the D1 state the Worker now owns, and the two copies
would diverge silently.

### Step 2 — Create a Cloudflare API token and find the zone tag

Create an API token in the Cloudflare dashboard (My Profile → API Tokens →
Create Token) with `Zone → Analytics → Read` permission, scoped at minimum to
the `quirky.gg` zone. Save the token value; you will put it in the Worker as a
secret in Step 4, not in any file in this repo.

Find the zone tag (Cloudflare now labels it "Zone ID") on the quirky.gg zone's
Overview page in the dashboard, right-hand sidebar. You will substitute it
into the `traffic_sources` insert in Step 5.

### Step 3 — Apply migrations 0004 through 0010 to the remote D1

```bash
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0004_products_and_traffic.sql)"
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0005_links.sql)"
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0006_workflow.sql)"
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0008_approval_hardening.sql)"
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0009_blocked.sql)"
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0010_job_snapshot.sql)"
```

Apply them in this order. There is no `migrations/0007_*.sql` file — that
number was skipped on purpose so `0009_blocked.sql` would sort after
`0008_approval_hardening.sql`, never before it; the gap is harmless.

All six migrations are additive only — new tables, columns, and triggers,
never a change to existing data. `0004`, `0005`, and `0009` are fully safe to
re-run (`CREATE TABLE`/`CREATE INDEX ... IF NOT EXISTS`). `0006`'s and
`0010`'s `ALTER TABLE ... ADD COLUMN` statements are not: SQLite has no `ADD
COLUMN IF NOT EXISTS`, so re-running either after it already succeeded fails
with "duplicate column name" on the first `ALTER TABLE` — re-run only if it
failed before any column was added. `0008` and `0009`'s triggers/tables are
safe to re-run either way.

**Warning:** `wrangler d1 execute --remote --file=` fails with authentication
error 10000. You must use `--command "$(cat ...)"` for anything remote. The
inverse is true locally: `--command` silently no-ops on multi-statement SQL
against `--local`, so local always needs `--file=` instead. Do not mix these
up between environments.

### Step 4 — Set the two secrets

```bash
npx wrangler secret put CF_API_TOKEN
npx wrangler secret put QUIRKY_STATS_TOKEN
```

Paste the Cloudflare token from Step 2 into the first prompt. `QUIRKY_STATS_TOKEN`
is the bearer token the `quirky.gg` app will expect on its `/_marketing/stats`
endpoint (see section 4) — it does not exist yet if that endpoint is not built
yet; put in a placeholder value now and rotate it once the endpoint ships.

### Step 5 — Register the two traffic sources

```bash
npx wrangler d1 execute threads-autoposter --remote --command "
INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
VALUES
  ('src_quirky_zone', 'prod_quirky', 'cloudflare_zone', 'Quirky — Cloudflare zone', '{\"zoneTag\":\"<ZONE_TAG_FROM_STEP_2>\"}', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('src_quirky_app', 'prod_quirky', 'app_endpoint', 'Quirky — app endpoint', '{\"statsUrl\":\"https://quirky.gg/_marketing/stats\",\"tokenVar\":\"QUIRKY_STATS_TOKEN\"}', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
"
```

Replace `<ZONE_TAG_FROM_STEP_2>` with the real zone tag. The `cloudflare_zone`
row is inserted `is_active = 1` — it starts polling on the next cron tick. The
`app_endpoint` row is inserted `is_active = 0` because `quirky.gg` does not
implement `/_marketing/stats` yet (section 4); flip it to `1` once it does.

### Step 6 — Deploy

```bash
npx wrangler deploy
```

### Step 7 — Verify

Confirm dry-run is still on:

```bash
npx wrangler d1 execute threads-autoposter --remote --command "SELECT key, value FROM app_settings WHERE key = 'dryRunMode'"
```

No row is expected, and no row means dry-run is ON — the settings repository
defaults `dryRunMode` to `true` in code (`worker/repositories.ts`) when no row
exists. Only a row with `value = 'false'` would mean dry-run is off.

Confirm the 18 orbit-handoff drafts survived:

```bash
npx wrangler d1 execute threads-autoposter --remote --command "SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%'"
```

Expect `18`.

Curl the nine routes and confirm every one is `200`:

```bash
BASE=https://threads-autoposter.rxlab.workers.dev
curl -s -o /dev/null -w "healthz %{http_code}\n" $BASE/healthz
for page in / /traffic /products /links /drafts /scheduled /deployed-apps /settings; do
  curl -s -o /dev/null -w "$page %{http_code}\n" "$BASE$page"
done
```

Then wait about an hour (the cron runs every minute, but `shouldPollNow` gates
the actual fetch to hourly per source) and check the first real poll:

```bash
npx wrangler d1 execute threads-autoposter --remote --command "SELECT id, last_polled_at, last_error FROM traffic_sources"
npx wrangler d1 execute threads-autoposter --remote --command "SELECT date, metric, value FROM traffic_daily ORDER BY date DESC LIMIT 10"
```

Expect `src_quirky_zone` to have a `last_polled_at` and a null `last_error`,
and `traffic_daily` to hold pageview rows. If `last_error` is set, read it —
it names the exact failure cause.

## Approval is now required

As of phase 1.5, nothing publishes without an approval on the home page, and
an approval covers exactly one post. This is deliberate, not a bug.

The eighteen live `orbit-handoff%` campaign drafts were never backfilled with
an approval, on purpose — see section `§6` of the phase 1.5 spec. That means
none of them can publish, by schedule or by publish-now, until someone opens
the home page and approves each one. If a schedule fires for one of them
before that happens, the schedule is left untouched (it stays due and fires
again on the next tick), and the draft is not silently dropped: it now shows
on the home page under "Needs approval" with a "blocked" pill, because a
schedule fired and was refused. Nothing about this depends on reading logs
anymore.

## 3. Before you trust the Cloudflare numbers

`tests/helpers/fixtures/cloudflare-analytics.json` is hand-written from the
documented `httpRequests1dGroups` GraphQL schema. It has never been checked
against a live Cloudflare API response — the file says so directly in its own
`_note` field. The poller's mapping logic (`worker/traffic/cloudflare.ts`) is
proven against this fixture, but the assumed response shape is not proven
against reality.

Once you have the API token from Step 2, record a real response:

```bash
curl -s -X POST https://api.cloudflare.com/client/v4/graphql \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"query":"query($zoneTag:String!,$since:Date!,$until:Date!){viewer{zones(filter:{zoneTag:$zoneTag}){httpRequests1dGroups(limit:60,filter:{date_geq:$since,date_leq:$until}){dimensions{date} sum{pageViews requests} uniq{uniques}}}}}","variables":{"zoneTag":"<ZONE_TAG>","since":"2026-08-01","until":"2026-09-01"}}'
```

Replace the recorded response into `tests/helpers/fixtures/cloudflare-analytics.json`
(strip or update the `_note` field once it is real), and the existing contract
test in `tests/traffic-pollers.test.ts` will then catch any upstream schema
change automatically. Until this is done, treat the Cloudflare traffic tier as
unverified against production.

## 4. The `/_marketing/stats` contract

This is the shape `quirky.gg` (or any future app) must implement for the
`app_endpoint` tier to work:

```
GET https://<app>/_marketing/stats?since=2026-08-01
Authorization: Bearer <per-source token>

{ "product": "quirky",
  "days": [ { "date": "2026-08-31",
              "metrics": { "signups": 12, "plays": 340 },
              "by_attribution": { "mkt_a1b2": { "signups": 3 } } } ] }
```

`date` must be a UTC calendar day. The repository and both pollers all key
daily rollups on UTC days (`worker/traffic/poll.ts` builds `since`/`until` with
`toISOString().slice(0, 10)`); a `date` in any other time zone will silently
misalign with the Cloudflare-tier rows for the same day.

`by_attribution` is keyed by short-link code — the same `code` value stored in
the `links` table and passed through as a UTM parameter on the tagged link.
This is what closes the chain from a specific post to a specific signup
(parsed today but not yet persisted — see Known follow-ups).

## 5. Known follow-ups

- `worker/app.ts` route handlers have no test harness. Three tasks hit this
  limitation; Task 8 worked around it by extracting `handleShortLinkRedirect`
  into `worker/links.ts` so it could be unit-tested directly.
- No CSRF token or authentication on any page route. This predates phase 1,
  but matters more now that the app has real write paths (products, links).
- `geo_signals` still needs migrating into `traffic_daily`. Phase 1 keeps it
  as-is and asserts so in a test; the migration is a follow-up.
- The `app_endpoint` traffic source stays `is_active = 0` until `quirky.gg`
  ships the `/_marketing/stats` endpoint described in section 4.
- Per-link attribution (`by_attribution` from `/_marketing/stats`) is parsed by the poller but not stored. The `outcomes` table that receives it is a phase 3 deliverable.
