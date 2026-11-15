-- Repurposes engagement_candidates for the AI-app research digest feature,
-- replacing the auto-reply pipeline this session found structurally
-- blocked (see docs/superpowers/specs/2026-11-10-threads-claude-reply-
-- engagement-design.md: SocialAPI has no free way to resolve an arbitrary
-- stranger's post to the ID its reply endpoint needs).
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0012_engagement_digest.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0012_engagement_digest.sql

-- Additive only, same reason as 0010: SQLite has no ADD COLUMN IF NOT
-- EXISTS, so a second apply errors with "duplicate column name" - safe and
-- expected, the first apply already did the work. reply_text/
-- replied_app_slug/provider_reply_id/resolved_post_id stay in place rather
-- than being dropped or renamed - SQLite can't change a CHECK constraint
-- without recreating the table, which would break this file's own
-- re-apply safety, so the code going forward just stops reading/writing
-- those four columns and the 'replied' status value is repurposed to mean
-- "included in a sent digest email" instead of "a reply was sent".
ALTER TABLE engagement_candidates ADD COLUMN summary     TEXT NOT NULL DEFAULT '';
ALTER TABLE engagement_candidates ADD COLUMN surfaced_at TEXT;
