# Flywheel

A production-leaning starter app for drafting, scheduling, and publishing Threads posts with Gemini-generated copy and Meta Threads OAuth wiring points.

It is designed to be useful before real credentials are added:

- Gemini generation falls back to deterministic placeholder content when no API key is present.
- Publishing runs in dry-run mode by default, so scheduled jobs still exercise the queue and history screens.
- Threads OAuth and publish flows are isolated behind services so real credentials can be dropped in later without restructuring the app.

## What is included

- Express + TypeScript app with a server-rendered dashboard
- SQLite persistence via `better-sqlite3`
- Draft editor, AI-assisted generation flow, schedules, history, and settings
- Background worker that enqueues and processes due jobs
- Threads-specific content splitting for long posts
- Meta OAuth start/callback routes with token storage placeholders
- `.env.example` and setup docs for local HTTPS host aliasing

## Local setup

```bash
cd ~/Developer/flywheel
cp .env.example .env
npm install
```

Threads local OAuth testing does not work well with plain `localhost`, so use a host alias and HTTPS cert:

```bash
echo "127.0.0.1 threads-local.test" | sudo tee -a /etc/hosts
brew install mkcert
mkcert threads-local.test
```

Then start the app:

```bash
npm run dev
```

Open:

- `https://threads-local.test:8080` after you wire HTTPS into your local proxy or terminate SSL upstream
- or `http://127.0.0.1:8080` for app development before OAuth testing

## Environment wiring

1. Fill in Gemini credentials when ready:
   - `GEMINI_API_KEY`
   - optional `GEMINI_MODEL`
2. Fill in Threads app details when ready:
   - `THREADS_APP_ID`
   - `THREADS_APP_SECRET`
   - `THREADS_REDIRECT_URI`
3. If you want the server bound somewhere else locally, set:
   - `HOST`
3. In Meta app settings, add the exact callback URL:
   - `https://threads-local.test:8080/auth/threads/callback`

## Main flows

### Drafting

Create drafts manually or generate them from a topic, source URL, voice, and audience. Drafts are stored in SQLite and can be published immediately or attached to recurring schedules.

### Scheduling

Supported schedule types:

- once
- daily
- weekdays
- weekly

The worker recalculates the next run after each successful enqueue.

### Publishing

Long content is split into Thread-sized segments. In dry-run mode, the app simulates publication and stores the results in history. Once you disable dry-run and connect a Threads account, the app uses the Threads publish endpoints.

## Verification

After dependencies are installed:

```bash
npm run check
npm test
```

## Render deployment

This repo includes a `render.yaml` blueprint for a single Render free web service.

The important deployment rules are:

- keep secrets out of git
- set `GEMINI_API_KEY`, `THREADS_APP_ID`, `THREADS_APP_SECRET`, `THREADS_REDIRECT_URI`, and `APP_URL` in Render environment variables
- keep `HOST=0.0.0.0` and `PORT=10000` on Render
- free Render services spin down after inactivity and do not support persistent disks

Recommended deploy commands:

```bash
npm install
npm run build
npm start
```

Render uses the `buildCommand` and `startCommand` from `render.yaml`.
The app listens on `/healthz` for health checks.
On the free tier, SQLite data lives on an ephemeral filesystem and may be lost on restart, redeploy, or spin-down.

The Cloudflare Worker/D1/Cron/Queues migration is in progress. The deployed Worker is currently in dry-run mode; production OAuth cutover and Render retirement remain gated. See the staged plan in [docs/cloudflare-migration-plan.md](docs/cloudflare-migration-plan.md).

## Logs

- Local logs appear in the terminal running `npm run dev` or `npm start`.
- Render logs appear on the service page in the Render Dashboard under `Logs`.
- Set `LOG_LEVEL=debug` if you want more detail about Gemini prompts and responses.
- The app logs Gemini request start, response status, fallback reasons, and a short preview of bad responses.

## Notes on API assumptions

This scaffold is aligned to the currently documented Threads API shape:

- OAuth authorization via `threads.net/oauth/authorize`
- token exchange and content publishing via `graph.threads.net`
- publishing through the container-then-publish flow

If Meta changes a field name or adds a required parameter, the adjustment should be isolated mainly to `src/services/threads-service.ts`.
