# AGENTS.md

## 1. Project Purpose
Threads Autoposter is a server-rendered TypeScript app for drafting, scheduling, and publishing Threads posts.
It supports Gemini-assisted draft generation, SQLite-backed persistence, recurring schedules, a background queue/worker, and a Meta Threads OAuth connection flow.

## 2. Architecture Overview
- Runtime: Node.js 22+ with ESM TypeScript.
- Web app: Express server in `src/app.ts` and `src/routes/web.ts`.
- Persistence: single-file SQLite via `node:sqlite` (`src/db/database.ts`, `src/db/schema.ts`).
- Background processing: in-process `WorkerService` started from `src/index.ts`.
- Rendering: server-side HTML generation in `src/views/render.ts` plus static CSS/JS in `src/public/`.
- External integrations: Gemini API for draft generation and Threads API for auth/profile/publishing.

## 3. Key Components
- `src/index.ts`: initializes schema, starts HTTP server, starts worker, handles shutdown.
- `src/config/env.ts`: validates env vars with `zod` and loads `.env`.
- `src/services/draft-service.ts`: draft CRUD and normalization.
- `src/services/settings-service.ts`: app settings plus Threads connection storage.
- `src/services/schedule-service.ts`: schedule creation and next-run calculation.
- `src/services/queue-service.ts`: enqueue/process publish jobs.
- `src/services/worker-service.ts`: interval polling of due schedules and queued jobs.
- `src/services/gemini-service.ts`: Gemini draft generation with deterministic fallback.
- `src/services/threads-service.ts`: Threads OAuth, profile lookup, and publish flow.
- `src/lib/time.ts` and `src/lib/text.ts`: schedule math and Threads segment splitting.

## 4. Development Commands
- `npm install`
- `npm run dev` starts the app with `tsx watch src/index.ts`.
- `npm run check` type-checks with `tsc --noEmit -p tsconfig.json`.
- `npm test` runs Vitest tests.
- `npm run build` compiles TypeScript to `dist/`.

## 5. Deployment Commands
- `npm run build && npm start`
- `npm start` runs `node dist/src/index.js`.
- Render blueprint is checked in as `render.yaml`.
- Render runtime uses `HOST=0.0.0.0` and `PORT=10000`.
- Free Render mode is configured, so there is no persistent disk.
- Secrets are supplied as Render env vars, not committed to git.

## 6. Environment Variables
- `NODE_ENV` (`development` | `test` | `production`), default `development`.
- `PORT`, default `8080`.
- `HOST`, default `127.0.0.1`.
- `APP_NAME`, default `Threads Autoposter`.
- `APP_URL`, default `http://127.0.0.1:8080`.
- `SESSION_SECRET`, default `replace-me` and needs later hardening.
- `DB_PATH`, default `./data/app.sqlite`.
- `POLL_INTERVAL_MS`, default `20000`.
- `DEFAULT_TIME_ZONE`, default `America/Vancouver`.
- `GEMINI_API_KEY` needed later for live generation.
- `GEMINI_MODEL`, default `gemini-2.5-flash`.
- `GEMINI_API_BASE_URL`, default `https://generativelanguage.googleapis.com/v1beta`.
- `THREADS_APP_ID`, `THREADS_APP_SECRET`, `THREADS_REDIRECT_URI` needed later for OAuth.
- On Render, keep `APP_URL` and `THREADS_REDIRECT_URI` aligned to the public HTTPS service URL.
- `THREADS_SCOPES`, default `threads_basic,threads_content_publish`.
- `THREADS_API_BASE_URL`, default `https://graph.threads.net`.
- `THREADS_AUTH_BASE_URL`, default `https://threads.net/oauth/authorize`.

## 7. Coding Conventions
- TypeScript strict mode, NodeNext module resolution, ESM imports with `.js` extensions.
- Prefer small service classes over large controllers.
- Keep business logic in services and helpers; routes should stay thin.
- Use synchronous SQLite access through `DatabaseSync`.
- Escape all HTML output in renderer helpers.
- Keep fallback behavior explicit when credentials are missing.

## 8. Testing Strategy
- Current automated tests cover pure helpers in `tests/time.test.ts` and `tests/text.test.ts`.
- `npm run check` is the fastest confidence check and passed in this workspace.
- `npm test` is configured, but in this workspace Vitest was not available on the PATH, so the command needs the project dependencies installed or repaired first.
- Needs verification: there are no integration or end-to-end tests checked in.

## 9. Important Implementation Details
- Draft generation falls back to deterministic placeholder copy when Gemini is not configured.
- Publishing defaults to dry-run mode and simulates output unless dry-run is disabled and a Threads connection exists.
- Long posts are split into <=500 character segments before publish.
- Schedules support `once`, `daily`, `weekdays`, and `weekly`.
- The worker polls on `POLL_INTERVAL_MS`, enqueues due schedules, then processes queued publish jobs.
- Threads OAuth uses a cookie-based `state` check in `/auth/threads/callback`.
- SQLite schema is created on startup; the DB file is created automatically at `DB_PATH`.

## 10. Known Limitations
- Needs verification: the README references `.env.example`, but that file was not present in this repo snapshot.
- Needs verification: local OAuth testing expects a host alias and HTTPS handling, but the repo does not include that proxy/cert setup.
- Publishing and OAuth depend on live Meta/Threads credentials and API behavior.
- The worker is in-process only; if the app stops, polling stops too.
- Free Render web services spin down after inactivity and do not support persistent disks, so SQLite data is ephemeral.
- Needs verification: no CI pipeline is included.
