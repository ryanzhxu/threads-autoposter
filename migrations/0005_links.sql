-- Phase 1: tagged short links and their clicks.
-- Clicks are the universal measurement signal, and the only one available for
-- Hacker News and Xiaohongshu.
-- Apply: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0005_links.sql)"

CREATE TABLE IF NOT EXISTS links (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  product_id      TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  content_ref     TEXT NOT NULL DEFAULT '',
  destination_url TEXT NOT NULL,
  utm_source      TEXT NOT NULL DEFAULT '',
  utm_medium      TEXT NOT NULL DEFAULT '',
  utm_campaign    TEXT NOT NULL DEFAULT '',
  utm_content     TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS link_clicks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id    TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  clicked_at TEXT NOT NULL,
  referrer   TEXT NOT NULL DEFAULT '',
  country    TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_link_clicks_link ON link_clicks(link_id, clicked_at DESC);
