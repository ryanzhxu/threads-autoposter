# Flywheel

A Cloudflare Worker (D1 + Queues) for drafting, scheduling, and publishing Threads posts, with Anthropic-generated copy and Meta Threads OAuth wiring points.

It is designed to be useful before real credentials are added:

- Draft generation falls back to deterministic placeholder content when no Anthropic API key is present.
- Publishing runs in dry-run mode by default, so scheduled jobs still exercise the queue and history screens.
- Threads OAuth and publish flows are isolated behind services so real credentials can be dropped in later without restructuring the app.

## What is included

- A single Cloudflare Worker (`worker/`) with a server-rendered dashboard (`src/views/`)
- D1 persistence, reached through repository adapters in `worker/repositories.ts`
- Draft editor, AI-assisted generation flow, schedules, history, and settings
- A `scheduled()` Cron handler that enqueues due jobs and polls traffic sources; a `queue()` consumer that processes publish jobs
- Threads-specific content splitting for long posts
- Meta OAuth start/callback routes with token storage in D1
- `.env.example` documenting the Worker secrets a developer needs to know about

## Local setup

```bash
cd ~/Developer/flywheel
npm install
```

Threads local OAuth testing does not work well with plain `localhost`, so use a host alias and HTTPS cert:

```bash
echo "127.0.0.1 threads-local.test" | sudo tee -a /etc/hosts
brew install mkcert
mkcert threads-local.test
```

Then start the Worker locally:

```bash
npm run worker:dev
```

`wrangler dev` runs against local D1/Queue emulation by default, so no Cloudflare credentials are required for local development.

Open:

- `https://threads-local.test:8080` after you wire HTTPS into your local proxy or terminate SSL upstream
- or `http://127.0.0.1:8080` for app development before OAuth testing

## Environment wiring

The Worker takes configuration from `wrangler.jsonc` `vars` and from Worker secrets set with `wrangler secret put` — there is no `.env` file loaded at runtime. See `.env.example` for the list of secret names and what each is for, and `wrangler.jsonc` for the non-secret vars (`APP_NAME`, `APP_URL`, `DEFAULT_TIME_ZONE`, `DRY_RUN_MODE`, and the Threads base URLs).

In Meta app settings, add the exact callback URL for whichever origin you are testing against, e.g.:
   - `https://threads-local.test:8080/auth/threads/callback`

## Main flows

### Drafting

Create drafts manually or generate them from a topic, source URL, voice, and audience. Drafts are stored in D1 and can be published immediately or attached to recurring schedules.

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
npm run worker:check
npm test
```

## Deployment

```bash
npm run worker:deploy
```

This runs `wrangler deploy`, which publishes `worker/index.ts` and its bindings (D1, the publish Queue, the Cron trigger, and static assets) as defined in `wrangler.jsonc`. The Worker listens on `/healthz` for health checks.

The Worker, D1 database, and both queues are deliberately still named `threads-autoposter`. See [HANDOFF.md](HANDOFF.md) for the operator-facing runbook covering the remaining deploy and cutover steps.

## Logs

- Local logs appear in the terminal running `npm run worker:dev`.
- For a deployed Worker, stream live logs with `npx wrangler tail`.

## Notes on API assumptions

This scaffold is aligned to the currently documented Threads API shape:

- OAuth authorization via `threads.net/oauth/authorize`
- token exchange and content publishing via `graph.threads.net`
- publishing through the container-then-publish flow

If Meta changes a field name or adds a required parameter, the adjustment should be isolated mainly to `worker/threads.ts`.
