-- Phase 1.5: link a draft to what it promotes, and make approval a property
-- of the system rather than a habit.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0006_workflow.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0006_workflow.sql

-- SQLite has no ADD COLUMN IF NOT EXISTS. Applying this file twice against
-- the same database errors with "duplicate column name". That is safe and
-- expected: the first apply already did the work. The local test harness
-- tolerates that specific error so the idempotence test can re-run every
-- migration; nothing else swallows it.

ALTER TABLE drafts ADD COLUMN product_id  TEXT REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE drafts ADD COLUMN link_id     TEXT REFERENCES links(id)    ON DELETE SET NULL;
ALTER TABLE drafts ADD COLUMN locale      TEXT NOT NULL DEFAULT '';
ALTER TABLE drafts ADD COLUMN approved_at TEXT;
ALTER TABLE drafts ADD COLUMN approved_by TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_drafts_approved ON drafts(approved_at);
CREATE INDEX IF NOT EXISTS idx_drafts_product  ON drafts(product_id);

-- The hard rule as a constraint the code cannot forget. An application check
-- protects against today's code; this protects against next year's refactor.
DROP TRIGGER IF EXISTS trg_publish_jobs_require_approval;
CREATE TRIGGER trg_publish_jobs_require_approval
BEFORE INSERT ON publish_jobs
FOR EACH ROW
WHEN (SELECT approved_at FROM drafts WHERE id = NEW.draft_id) IS NULL
BEGIN
  SELECT RAISE(ABORT, 'publish blocked: draft has no approval');
END;
