-- Threads "built with Claude" reply engagement: candidate tracking, plus
-- the three rxlab products this feature can promote that are not seeded yet.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0011_engagement.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0011_engagement.sql

CREATE TABLE IF NOT EXISTS engagement_candidates (
  id                 TEXT PRIMARY KEY,
  source             TEXT NOT NULL CHECK (source IN ('search','manual')),
  post_url           TEXT NOT NULL,
  resolved_post_id   TEXT NOT NULL DEFAULT '',
  post_text_snapshot TEXT NOT NULL DEFAULT '',
  discovered_at      TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new','skipped_not_relevant','skipped_duplicate','blocked_pending_advanced_access','replied','failed')),
  replied_app_slug   TEXT NOT NULL DEFAULT '',
  reply_text         TEXT NOT NULL DEFAULT '',
  provider_reply_id  TEXT NOT NULL DEFAULT '',
  replied_at         TEXT,
  error_message      TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_engagement_candidates_url ON engagement_candidates(post_url);
CREATE INDEX IF NOT EXISTS idx_engagement_candidates_status ON engagement_candidates(status, discovered_at DESC);

-- Fill in real url/positioning from ~/Developer/rxlab/public/index.html (Step 1).
INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_vancouverbusmap', 'vancouverbusmap', 'Vancouver Bus Map', 'https://vanbus.ryanxu.dev', 'active', 'Real-time Metro Vancouver transit, engineered to run inside a tight API budget.', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'vancouverbusmap');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_courtly', 'courtly', 'Courtly', 'https://courtly.ryanxu.dev', 'active', 'Fair rotations for racquet sports', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'courtly');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_neonkeep', 'neonkeep', 'Neon Keep', 'https://neon-keep.ryanxu.dev', 'active', 'Two arcade challenges. No install. No mercy.', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'neonkeep');
