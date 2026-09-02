-- Routine (once-daily) snapshot of quirky.gg's /api/geo-top, filtered to pairs
-- that clear its own minPlays threshold (real plays, not crawler opens).
-- Read-only signal for planning future posts; nothing here drives auto-posting.
-- Apply: npx wrangler d1 execute threads-autoposter --remote --file=migrations/0003_geo_signals.sql

CREATE TABLE IF NOT EXISTS geo_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  checked_at TEXT NOT NULL,
  source_generated_at TEXT NOT NULL,
  sampled INTEGER NOT NULL,
  game TEXT NOT NULL,
  region TEXT NOT NULL,
  opens INTEGER NOT NULL,
  plays INTEGER NOT NULL,
  score INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_geo_signals_checked_at
  ON geo_signals(checked_at DESC);
