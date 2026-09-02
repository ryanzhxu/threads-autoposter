-- Phase 1.5 fix round 1: close two ways the approval rule could be walked
-- around. Neither is reachable from today's code, but the whole point of a
-- DB trigger over an application check is protecting code that does not
-- exist yet.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0008_approval_hardening.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0008_approval_hardening.sql

-- BYPASS 1: an empty string is not NULL, so approved_at = '' would slip past
-- trg_publish_jobs_require_approval's IS NULL test. Treat "approved" as
-- meaning a real timestamp, never blank. Cover both UPDATE and INSERT so the
-- rule holds however the blank value arrives.
DROP TRIGGER IF EXISTS trg_drafts_approved_at_not_blank;
CREATE TRIGGER trg_drafts_approved_at_not_blank
BEFORE UPDATE OF approved_at ON drafts
FOR EACH ROW
WHEN NEW.approved_at IS NOT NULL AND TRIM(NEW.approved_at) = ''
BEGIN
  SELECT RAISE(ABORT, 'approved_at must be a timestamp or NULL, not blank');
END;

DROP TRIGGER IF EXISTS trg_drafts_approved_at_not_blank_insert;
CREATE TRIGGER trg_drafts_approved_at_not_blank_insert
BEFORE INSERT ON drafts
FOR EACH ROW
WHEN NEW.approved_at IS NOT NULL AND TRIM(NEW.approved_at) = ''
BEGIN
  SELECT RAISE(ABORT, 'approved_at must be a timestamp or NULL, not blank');
END;

-- BYPASS 2: trg_publish_jobs_require_approval only fires BEFORE INSERT.
-- Without this, an existing publish_jobs row could be repointed at an
-- unapproved draft after the fact. Fires only when draft_id is the column
-- being written, so ordinary status/started_at/finished_at updates during a
-- normal publish are untouched.
DROP TRIGGER IF EXISTS trg_publish_jobs_reassign_requires_approval;
CREATE TRIGGER trg_publish_jobs_reassign_requires_approval
BEFORE UPDATE OF draft_id ON publish_jobs
FOR EACH ROW
WHEN (SELECT approved_at FROM drafts WHERE id = NEW.draft_id) IS NULL
BEGIN
  SELECT RAISE(ABORT, 'publish blocked: draft has no approval');
END;
