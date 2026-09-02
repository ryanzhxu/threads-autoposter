import { db, type DatabaseClient } from "./database.js";

function ensureDraftColumn(database: DatabaseClient, columnName: string, definition: string): void {
  const columns = database.prepare("PRAGMA table_info(drafts)").all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === columnName)) {
    return;
  }

  database.exec(`ALTER TABLE drafts ADD COLUMN ${definition}`);
}

export function initializeSchema(database: DatabaseClient = db): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      body TEXT NOT NULL,
      hashtags TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      tone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      last_generated_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      draft_id TEXT NOT NULL,
      label TEXT NOT NULL,
      schedule_type TEXT NOT NULL,
      run_at TEXT,
      weekdays TEXT NOT NULL DEFAULT '',
      time_of_day TEXT NOT NULL DEFAULT '',
      time_zone TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      auto_publish INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(draft_id) REFERENCES drafts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL DEFAULT '',
      account_name TEXT NOT NULL DEFAULT '',
      access_token TEXT NOT NULL DEFAULT '',
      refresh_token TEXT NOT NULL DEFAULT '',
      token_expires_at TEXT,
      scopes TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS publish_jobs (
      id TEXT PRIMARY KEY,
      draft_id TEXT NOT NULL,
      schedule_id TEXT,
      content_snapshot TEXT NOT NULL,
      segments_json TEXT NOT NULL,
      status TEXT NOT NULL,
      mode TEXT NOT NULL,
      error_message TEXT NOT NULL DEFAULT '',
      provider_post_id TEXT NOT NULL DEFAULT '',
      published_url TEXT NOT NULL DEFAULT '',
      scheduled_for TEXT,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(draft_id) REFERENCES drafts(id) ON DELETE CASCADE,
      FOREIGN KEY(schedule_id) REFERENCES schedules(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_schedules_next_run_at
      ON schedules(next_run_at);

    CREATE INDEX IF NOT EXISTS idx_publish_jobs_status_created_at
      ON publish_jobs(status, created_at DESC);
  `);

  ensureDraftColumn(database, "generation_mode", "generation_mode TEXT NOT NULL DEFAULT 'manual'");
  ensureDraftColumn(database, "generation_detail", "generation_detail TEXT NOT NULL DEFAULT ''");
}
