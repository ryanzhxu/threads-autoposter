import { db, type DatabaseClient } from "../db/database.js";
import type { JobStatus, PublishJob } from "../types/domain.js";
import type { SyncPublishJobRepository } from "../ports/publishing.js";

function mapJob(row: Record<string, unknown>): PublishJob {
  return {
    id: String(row.id), draftId: String(row.draft_id), scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    contentSnapshot: String(row.content_snapshot), segmentsJson: String(row.segments_json), status: String(row.status) as JobStatus,
    mode: String(row.mode) as "manual" | "scheduled", errorMessage: String(row.error_message), providerPostId: String(row.provider_post_id), publishedUrl: String(row.published_url),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null, startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null, createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

export class SqlitePublishJobRepository implements SyncPublishJobRepository {
  constructor(private readonly database: DatabaseClient = db) {}

  createJob(input: { id: string; draftId: string; scheduleId?: string | null; contentSnapshot: string; segmentsJson: string; mode: "manual" | "scheduled"; scheduledFor?: string | null }): PublishJob {
    this.database.prepare(`
      INSERT INTO publish_jobs (id, draft_id, schedule_id, content_snapshot, segments_json, status, mode, error_message, provider_post_id, published_url, scheduled_for, started_at, finished_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, '', '', '', ?, NULL, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(input.id, input.draftId, input.scheduleId ?? null, input.contentSnapshot, input.segmentsJson, input.mode, input.scheduledFor ?? null);
    return this.getJob(input.id) as PublishJob;
  }

  getJob(id: string): PublishJob | null {
    const row = this.database.prepare("SELECT * FROM publish_jobs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapJob(row) : null;
  }

  listRecentJobs(limit: number): PublishJob[] {
    const rows = this.database.prepare("SELECT * FROM publish_jobs ORDER BY created_at DESC LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map(mapJob);
  }

  listQueuedJobs(): PublishJob[] {
    const rows = this.database.prepare("SELECT * FROM publish_jobs WHERE status = 'queued' ORDER BY created_at ASC").all() as Record<string, unknown>[];
    return rows.map(mapJob);
  }

  markPublishing(id: string, startedAt: string): void {
    this.database.prepare("UPDATE publish_jobs SET status = 'publishing', started_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(startedAt, id);
  }

  markCompleted(id: string, status: Extract<JobStatus, "published" | "simulated">, input: { providerPostId: string; publishedUrl: string; errorMessage: string; finishedAt: string }): void {
    this.database.prepare("UPDATE publish_jobs SET status = ?, provider_post_id = ?, published_url = ?, error_message = ?, finished_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(status, input.providerPostId, input.publishedUrl, input.errorMessage, input.finishedAt, id);
  }

  markFailed(id: string, message: string, finishedAt: string): void {
    this.database.prepare("UPDATE publish_jobs SET status = 'failed', error_message = ?, finished_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(message, finishedAt, id);
  }
}
