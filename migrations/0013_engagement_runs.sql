-- A per-day log of what the AI-app research digest actually did, so
-- /engagement can show "ran on day X, found nothing" or "ran on day X,
-- emailed these N posts" for every day, not just the single most recent
-- run app_settings.engagementLastRunAt/Reason already tracked.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0013_engagement_runs.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0013_engagement_runs.sql

CREATE TABLE IF NOT EXISTS engagement_runs (
  id             TEXT PRIMARY KEY,
  ran_at         TEXT NOT NULL,
  outcome        TEXT NOT NULL,
  surfaced_posts TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_engagement_runs_ran_at ON engagement_runs(ran_at DESC);
