# AGENTS.md

## 1. Project Purpose
Flywheel is a single Cloudflare Worker that runs a marketing system for a portfolio of apps: a server-rendered dashboard for drafting, scheduling, and publishing Threads posts, plus a traffic dashboard and tagged short links for attribution.
It supports Gemini-assisted draft generation, D1-backed persistence, recurring schedules, a Cron-driven publish queue, dual-tier traffic ingest (Cloudflare Analytics and app-reported stats), and a Meta Threads OAuth connection flow.

## 2. Architecture Overview
- Runtime: the Cloudflare Workers runtime in production; local tooling (wrangler, tsc, vitest) requires Node.js 22+.
- Worker entrypoint: `worker/index.ts` exports `fetch`/`scheduled`/`queue` handlers, all delegating to `WorkerApp` in `worker/app.ts`.
- Persistence: Cloudflare D1, reached through repository adapters (`worker/repositories.ts`, `worker/traffic/repository.ts`, `worker/links.ts`). Schema lives in ordered SQL files under `migrations/`.
- Background processing: a Cron trigger (`triggers.crons` in `wrangler.jsonc`, currently every minute) drives `scheduled()`, which enqueues due publish jobs and polls traffic sources; a Queue consumer (`queue()`) processes publish jobs.
- Rendering: server-side HTML generation in `src/views/render.ts` (dashboard/drafts/settings), `src/views/scheduled-history.ts` (scheduled/history), `src/views/deployed-apps.ts` (deployed apps list/detail), and `src/views/traffic.ts` (traffic/products/links), plus static assets in `src/public/` served through the `ASSETS` binding.
- External integrations: Gemini API for draft generation, the Threads API for OAuth/profile/publishing, and the Cloudflare GraphQL Analytics API plus per-app `/_marketing/stats` endpoints for traffic ingest.

## 3. Key Components
- `worker/index.ts`: Cloudflare entrypoint; constructs `WorkerApp` per invocation.
- `worker/app.ts`: route dispatch for all page and form routes, Threads OAuth start/callback, draft generate/publish, `scheduled()` (enqueue + traffic poll), and `queue()` (publish job consumer).
- `worker/repositories.ts`: D1 repository adapters for drafts, schedules, settings, connections, and publish jobs.
- `worker/threads.ts`: Threads OAuth, profile lookup, and the container-then-publish flow.
- `worker/links.ts`: short-link repository and redirect handler.
- `worker/traffic/poll.ts`: orchestrates polling across active traffic sources; `cloudflare.ts` and `app-endpoint.ts` are the two tier fetchers; `metrics.ts` enforces metric ownership per tier; `repository.ts` is the D1 traffic repository.
- `worker/types.ts`: `Env` interface and the D1/Queue/Assets binding shims.
- `src/ports/async-publishing.ts`: repository and publisher port interfaces that the `worker/` adapters implement.
- `src/lib/time.ts` and `src/lib/text.ts`: schedule math and Threads segment splitting.
- `src/types/domain.ts`: shared domain types (`Draft`, `Schedule`, `AppSettings`, etc.).

## 4. Development Commands
- `npm install`
- `npm run worker:dev` starts the Worker locally with `wrangler dev` (local D1/Queue emulation by default).
- `npm run check` type-checks `src/**/*.ts` and `tests/**/*.ts` with `tsc --noEmit -p tsconfig.json`.
- `npm run worker:check` type-checks the Worker (`worker/**/*.ts` plus the `src/` files it imports) with `tsc --noEmit -p worker/tsconfig.json`. Both `check` scripts must pass; each covers a different half of the repo.
- `npm test` runs Vitest tests.

## 5. Deployment Commands
- `npm run worker:deploy` runs `wrangler deploy`, publishing `worker/index.ts` and the bindings declared in `wrangler.jsonc` (D1, publish Queue + DLQ, Cron trigger, static assets).
- See [HANDOFF.md](HANDOFF.md) for the full operator runbook: applying pending D1 migrations, setting secrets, registering traffic sources, and verification steps.

## 6. Environment Variables
Non-secret configuration lives in `wrangler.jsonc` under `vars`: `APP_NAME`, `APP_URL`, `DEFAULT_TIME_ZONE`, `DRY_RUN_MODE`, `MEDIA_BASE_URL`, `THREADS_SCOPES`, `THREADS_API_BASE_URL`, `THREADS_AUTH_BASE_URL`, `GEMINI_MODEL`, `GEMINI_API_BASE_URL`.

Secrets are set with `wrangler secret put` and are never committed. See `.env.example` for the full list and what each is for: `THREADS_APP_ID`, `THREADS_APP_SECRET`, `THREADS_REDIRECT_URI`, `GEMINI_API_KEY`, `STATS_KEY`, `CF_API_TOKEN`, and per-app-source tokens such as `QUIRKY_STATS_TOKEN` (the secret name for an `app_endpoint` traffic source is looked up dynamically from that source's `tokenVar` config, so its name is not fixed in `worker/types.ts`).

## 7. Coding Conventions
- TypeScript strict mode, ESM imports with `.js` extensions (`worker/tsconfig.json` uses `Bundler` resolution; `tsconfig.json` uses `NodeNext`).
- Keep business logic in repository adapters and `src/lib/` helpers; keep route handling in `worker/app.ts` declarative where practical.
- D1's binding API is asynchronous; all repository methods are async.
- Escape all HTML output in renderer helpers (`escapeHtml` in `src/views/render.ts`).
- Keep fallback behavior explicit when credentials are missing.

## 8. Testing Strategy
- `tests/` covers pure helpers (`time.test.ts`, `text.test.ts`), D1 repository behavior (`traffic-repository.test.ts`, `links.test.ts`, `migrations.test.ts`), traffic polling and metric ownership (`traffic-poll.test.ts`, `traffic-pollers.test.ts`, `traffic-metrics.test.ts`), and view rendering (`views.test.ts`, `views-traffic.test.ts`).
- `tests/helpers/d1.ts` provides an in-memory D1 test double used across the repository/migration tests.
- `npm run check` and `npm run worker:check` are both required for full type coverage — see section 4.
- `worker/app.ts` route handlers have no test harness; logic that needs unit coverage should be extracted into a testable module first, as `worker/links.ts` was for short-link redirects.

## 9. Important Implementation Details
- Draft generation falls back to deterministic placeholder copy when Gemini is not configured.
- Publishing defaults to dry-run mode (`DRY_RUN_MODE` var) and simulates output unless dry-run is disabled and a Threads connection exists.
- Long posts are split into <=500 character segments before publish.
- Schedules support `once`, `daily`, `weekdays`, and `weekly`.
- The Cron trigger fires every minute; `scheduled()` enqueues due schedules and processes due publish jobs. Traffic sources are polled independently, gated to at most once per hour per source by `shouldPollNow` in `worker/traffic/poll.ts`.
- A traffic source's `last_polled_at` records the last poll that completed without error, not the last poll that returned data — a poll can succeed with zero points written.
- Threads OAuth uses a cookie-based `state` check in `/auth/threads/callback`.
- D1 schema changes are applied as migrations under `migrations/`, not created automatically at runtime — see HANDOFF.md for applying them to the remote database.

## 10. Known Limitations
- Publishing and OAuth depend on live Meta/Threads credentials and API behavior.
- No CSRF token or authentication on any page route.
- `geo_signals` still needs migrating into `traffic_daily` (tracked, not yet done).
- Per-link attribution (`by_attribution` from `/_marketing/stats`) is parsed by the poller but not yet persisted; the `outcomes` table that receives it is a later deliverable.
- See HANDOFF.md section 5 ("Known follow-ups") for the current, authoritative list of deployment-stage gaps.
