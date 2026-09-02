# Cloudflare Worker migration plan

Status: implementation/cutover in progress. Do not change Meta callback URLs or remove the Render service until the cutover gates below are explicitly satisfied.

To complete live cutover, set these Worker secrets through Cloudflare's secret manager (do not commit or paste values into source control): `THREADS_APP_ID`, `THREADS_APP_SECRET`, and `THREADS_REDIRECT_URI` (the Worker callback is `https://threads-autoposter.rxlab.workers.dev/auth/threads/callback`). Set `GEMINI_API_KEY` if live Gemini generation is required. Then complete OAuth against the new callback and perform an explicitly approved live-post smoke test before retiring Render.

Current implementation state (2026-07-26): a dry-run Worker is deployed at `https://threads-autoposter.rxlab.workers.dev`; D1 contains the two local drafts; the publish Queue, dead-letter Queue, and one-minute Cron trigger are active. The Render service remains live. The cutover is not complete because the real Gemini/Threads secrets are configured on Render but are not available for safe transfer through the current connectors, and the Meta callback URL has not been changed.

## Target architecture

| Current responsibility | Cloudflare target | Boundary to preserve |
| --- | --- | --- |
| Express routes and static assets | Worker `fetch()` handler plus static assets | Existing paths, form behavior, health check, and OAuth callbacks |
| SQLite file | D1 database | Draft, schedule, settings, connection, and publish-job semantics |
| In-process polling | Worker `scheduled()` handler driven by a Cron Trigger | Due-schedule calculation and enqueue ordering |
| In-process publish loop | Queue producer and `queue()` consumer | Dry-run behavior, auto-publish holds, job history, and failure recording |
| Process environment | Worker variables and secrets | No secrets in source, logs, queue messages, or D1 migrations |

The HTTP, scheduled, and queue handlers can live in one Worker initially. Split Workers only if operational ownership or scaling requires it.

## Required design changes before infrastructure work

1. Keep queue orchestration dependent on domain ports rather than concrete SQLite services. The current `DraftRepository`, `ScheduleRepository`, `SettingsRepository`, and `ThreadsPublisher` interfaces are the first seam.
2. Add a `PublishJobRepository` port and move publish-job SQL out of `QueueService` before introducing D1.
3. Convert repository ports to asynchronous methods in one focused change. D1's binding API is asynchronous, so a synchronous compatibility layer would hide the real runtime contract.
4. Pass an explicit clock and ID generator into scheduling/job creation where deterministic tests need them.
5. Keep the Threads HTTP client independent of the runtime fetch implementation and configuration source.

## D1 data plan

1. Translate the existing schema into ordered D1 migration files. Retain existing IDs, timestamps, statuses, indexes, and foreign-key relationships unless a tested incompatibility requires a change.
2. Implement D1 repository adapters with prepared statements and bound parameters. Use D1 `batch()` where job creation and schedule advancement must commit together.
3. Add uniqueness for each scheduled occurrence, such as `(schedule_id, scheduled_for)`, so repeated Cron invocations cannot create duplicate jobs.
4. Add a queue-delivery/idempotency key to `publish_jobs`. Queue delivery is at least once, so the consumer must treat an already completed key as success without publishing again.
5. Define an atomic claim transition from `queued` to `publishing`. Only the claimant may call Threads. A stale-claim recovery policy must distinguish an interrupted attempt from a confirmed provider post.
6. Never store access tokens in queue payloads. Queue messages should carry only a stable job ID; the consumer reads the current connection from D1.

## Runtime flow

### HTTP `fetch()` handler

- Serve the current pages, form actions, static assets, and `/healthz`.
- Preserve `/auth/threads/start`, `/auth/threads/callback`, `/auth/threads/uninstall`, and `/auth/threads/delete` paths.
- Keep the OAuth state cookie short-lived, `HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS.
- Validate the callback state before token exchange, save the resulting connection through the repository port, clear the state cookie, and redirect exactly as the current app does.
- Enqueue publish-now requests by durable job ID instead of processing the entire queue inside the request.

### Cron `scheduled()` handler

- Run every minute in UTC; application schedule calculations continue to use each schedule's stored IANA timezone.
- Query due schedules using the event's scheduled timestamp, not wall-clock time created later in the handler.
- Atomically create one publish job per due occurrence and advance/deactivate the schedule.
- Send each newly created job ID to the publish queue.
- Record metrics for due schedules, jobs created, duplicates skipped, and enqueue failures.

### Queue `queue()` handler

- Process messages individually so one provider failure does not force successful messages to be published again.
- Load the job, draft snapshot, settings, schedule policy, and connection from D1.
- Preserve current outcomes: `simulated` for dry-run or missing connection, `simulated` for scheduled jobs with auto-publish disabled, `published` on provider success, and `failed` after terminal failure.
- Acknowledge only after D1 records the terminal result. Retry transient provider/network errors with bounded backoff; send exhausted messages to a dead-letter queue.
- Treat Meta validation/authentication errors as terminal unless the error classification explicitly says a retry can succeed.

## Delivery phases and gates

### Phase 1: local architecture

- Add the remaining repository port and async contracts.
- Run all existing characterization tests against SQLite adapters.
- Gate: no behavior change in the current Node/Render runtime.

### Phase 2: local Worker adapter

- Add Worker `fetch`, `scheduled`, and `queue` entry points plus D1 repositories.
- Run D1 migrations and integration tests under the local Workers runtime.
- Gate: route, OAuth, schedule, dry-run, publish-success, publish-failure, retry, and idempotency tests pass without external credentials.

### Phase 3: isolated Cloudflare staging

- Create separate staging D1, publish queue, dead-letter queue, Worker, and secrets.
- Use a staging Meta app or separate callback URL; do not repoint production OAuth.
- Keep publishing in dry-run first, then perform one explicitly approved test post.
- Gate: D1 state, Cron enqueue, Queue consumption, OAuth callback, logs, and the test post are verified end to end.

### Phase 4: data rehearsal

- Export a copy of SQLite, transform it, and import it into staging D1.
- Compare row counts and sampled records for every table, excluding or redacting access tokens from reports.
- Rehearse the production import and measure the required write-free window.
- Gate: repeatable migration with documented validation and rollback commands.

### Phase 5: approved production cutover

- Pause schedule mutation and publishing on Render.
- Take the final SQLite backup, import and verify D1, then configure the production Worker and exact Meta callback URL.
- Keep the Render service intact but unable to publish while Worker smoke checks run.
- Verify health, settings, OAuth, manual dry-run, Cron enqueue, Queue consumption, and one approved live post.
- Move traffic only after all checks pass.

### Phase 6: rollback window and retirement

- Roll back traffic and Meta callback configuration to Render if a cutover gate fails before new Worker-side writes become authoritative.
- If Worker writes have begun, stop both publishers and reconcile D1 back to the backup boundary before choosing a runtime; never run both schedulers concurrently.
- Retain the Render service and backup for an agreed observation window.
- Remove Render only after explicit approval and after Cloudflare production behavior is verified.

## Verification matrix

- OAuth: valid state, missing/mismatched state, token exchange failure, profile failure, successful connection save, uninstall, and delete callbacks.
- Scheduling: once, daily, weekdays, weekly, timezone/DST boundaries, duplicate Cron delivery, and empty/missing drafts.
- Publishing: dry-run, missing connection, auto-publish hold, one segment, reply chain, permalink lookup failure, provider rejection, retry, DLQ, and idempotent redelivery.
- Data: migration ordering, schema parity, row counts, timestamps, indexes, foreign keys, and token secrecy.
- Operations: local scheduled-event test, staging Cron observation, queue backlog, retry count, DLQ alert, Worker logs, and rollback rehearsal.

## Current platform references

- [Workers handlers](https://developers.cloudflare.com/workers/runtime-apis/handlers/)
- [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [D1 Worker API](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [Queues JavaScript APIs](https://developers.cloudflare.com/queues/configuration/javascript-apis/)
- [Queues delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)
- [Queue retries and batching](https://developers.cloudflare.com/queues/configuration/batching-retries/)
- [Dead-letter queues](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/)
