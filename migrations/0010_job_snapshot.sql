-- Phase 1.5 fix round 3: freeze what a job publishes at enqueue time, not at
-- publish time. Before this, processJob read hashtags and the promo clip
-- from the LIVE draft row when it finally ran, even though the post body
-- itself (segments_json) was already frozen at approval time. Editing a
-- draft after it was queued (which revokes approval, but the already-queued
-- job keeps running) could publish the approved body with different
-- hashtags or a different clip than what was approved.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0010_job_snapshot.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0010_job_snapshot.sql

-- SQLite has no ADD COLUMN IF NOT EXISTS. Applying this file twice against
-- the same database errors with "duplicate column name". That is safe and
-- expected: the first apply already did the work. The local test harness
-- tolerates that specific error so the idempotence test can re-run every
-- migration; nothing else swallows it.

-- Nullable and additive only. NULL means "no snapshot was captured" - true
-- for every job row created before this migration - and processJob falls
-- back to the live draft in that case, so existing queued/history rows keep
-- publishing exactly as they did before this change.
ALTER TABLE publish_jobs ADD COLUMN hashtags_snapshot  TEXT;
ALTER TABLE publish_jobs ADD COLUMN media_url_snapshot TEXT;
