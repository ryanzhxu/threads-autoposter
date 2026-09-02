-- A schedule that fires for an unapproved draft must leave a trace the
-- operator can see. Logs are not enough: nothing in the UI reads them.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0009_blocked.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0009_blocked.sql

CREATE TABLE IF NOT EXISTS blocked_publishes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id    TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  schedule_id TEXT,
  blocked_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blocked_publishes_draft ON blocked_publishes(draft_id, blocked_at DESC);
