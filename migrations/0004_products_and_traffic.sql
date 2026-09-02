-- Phase 1: the products registry and the two-tier traffic store.
-- Additive only. Nothing existing is renamed or dropped.
-- Apply: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0004_products_and_traffic.sql)"
--   (--file= fails with authentication error 10000; see spec section 9.)

CREATE TABLE IF NOT EXISTS products (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  positioning TEXT NOT NULL DEFAULT '',
  icp         TEXT NOT NULL DEFAULT '',
  locales     TEXT NOT NULL DEFAULT '',
  asset_path  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- kind decides which poller reads this row, and which metrics it may write.
-- config_json holds the tier-specific settings:
--   cloudflare_zone -> { "zoneTag": "..." }
--   app_endpoint    -> { "statsUrl": "https://quirky.gg/_marketing/stats", "tokenVar": "QUIRKY_STATS_TOKEN" }
CREATE TABLE IF NOT EXISTS traffic_sources (
  id             TEXT PRIMARY KEY,
  product_id     TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('cloudflare_zone','app_endpoint')),
  label          TEXT NOT NULL DEFAULT '',
  config_json    TEXT NOT NULL DEFAULT '{}',
  is_active      INTEGER NOT NULL DEFAULT 1,
  last_polled_at TEXT,
  last_error     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_traffic_sources_product ON traffic_sources(product_id, is_active);

-- Daily rollups. Stored in D1 so history outlives Cloudflare's free-plan
-- retention of roughly one month.
-- The primary key is what makes the hourly re-fetch of today and yesterday an
-- upsert rather than a duplicate.
CREATE TABLE IF NOT EXISTS traffic_daily (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  metric     TEXT NOT NULL,
  value      INTEGER NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('cloudflare_zone','app_endpoint')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (product_id, date, metric)
);

CREATE INDEX IF NOT EXISTS idx_traffic_daily_lookup ON traffic_daily(product_id, date DESC);

-- Seed. Registry scope is Quirky only at first; the schema is built for many.
INSERT OR IGNORE INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
VALUES (
  'prod_quirky',
  'quirky',
  'Quirky',
  'https://quirky.gg',
  'active',
  'A hub of daily browser mini-games. No download, no signup, one streak across all of them.',
  'Casual puzzle players who want a two-minute daily habit.',
  'en,yue',
  'quirky-promo/',
  '2026-09-01T00:00:00.000Z',
  '2026-09-01T00:00:00.000Z'
);
