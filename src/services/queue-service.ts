import { randomUUID } from "node:crypto";
import { db } from "../db/database.js";
import { splitThreadSegments } from "../lib/text.js";
import { log } from "../lib/log.js";
import type { Draft, JobStatus, PublishJob } from "../types/domain.js";
import { DraftService } from "./draft-service.js";
import { ScheduleService } from "./schedule-service.js";
import { SettingsService } from "./settings-service.js";
import { ThreadsService } from "./threads-service.js";

function mapJob(row: Record<string, unknown>): PublishJob {
  return {
    id: String(row.id),
    draftId: String(row.draft_id),
    scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    contentSnapshot: String(row.content_snapshot),
    segmentsJson: String(row.segments_json),
    status: String(row.status) as JobStatus,
    mode: String(row.mode) as "manual" | "scheduled",
    errorMessage: String(row.error_message),
    providerPostId: String(row.provider_post_id),
    publishedUrl: String(row.published_url),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export class QueueService {
  constructor(
    private readonly drafts = new DraftService(),
    private readonly schedules = new ScheduleService(),
    private readonly settings = new SettingsService(),
    private readonly threads = new ThreadsService()
  ) {}

  private createJobRecord(input: {
    draft: Draft;
    scheduleId?: string | null;
    mode: "manual" | "scheduled";
    scheduledFor?: string | null;
  }): PublishJob {
    const id = randomUUID();
    const segments = splitThreadSegments(input.draft.body, input.draft.hashtags);

    db.prepare(
      `
        INSERT INTO publish_jobs (
          id, draft_id, schedule_id, content_snapshot, segments_json, status, mode,
          error_message, provider_post_id, published_url, scheduled_for, started_at,
          finished_at, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, 'queued', ?, '', '', '', ?, NULL, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `
    ).run(
      id,
      input.draft.id,
      input.scheduleId ?? null,
      input.draft.body,
      JSON.stringify(segments),
      input.mode,
      input.scheduledFor ?? null
    );

    return this.getJob(id) as PublishJob;
  }

  getJob(id: string): PublishJob | null {
    const row = db.prepare("SELECT * FROM publish_jobs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapJob(row) : null;
  }

  listRecentJobs(limit = 30): PublishJob[] {
    const rows = db
      .prepare("SELECT * FROM publish_jobs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(mapJob);
  }

  enqueueManualDraft(draftId: string): PublishJob {
    const draft = this.drafts.getDraft(draftId);
    if (!draft) {
      throw new Error("Draft not found");
    }
    if (!draft.body.trim()) {
      throw new Error("Draft body is empty");
    }

    return this.createJobRecord({ draft, mode: "manual" });
  }

  enqueueDueSchedules(nowIso = new Date().toISOString()): number {
    const dueSchedules = this.schedules.getDueSchedules(nowIso);
    let count = 0;

    for (const schedule of dueSchedules) {
      const draft = this.drafts.getDraft(schedule.draftId);
      if (!draft || !draft.body.trim()) {
        this.schedules.markEnqueued(schedule, nowIso);
        continue;
      }

      this.createJobRecord({
        draft,
        scheduleId: schedule.id,
        mode: "scheduled",
        scheduledFor: schedule.nextRunAt
      });
      this.schedules.markEnqueued(schedule, nowIso);
      count += 1;
    }

    return count;
  }

  async processQueue(): Promise<number> {
    const queuedRows = db
      .prepare("SELECT * FROM publish_jobs WHERE status = 'queued' ORDER BY created_at ASC")
      .all() as Record<string, unknown>[];

    let processed = 0;
    for (const row of queuedRows) {
      const job = mapJob(row);
      const draft = this.drafts.getDraft(job.draftId);
      let segments: string[] = [];
      try {
        segments = JSON.parse(job.segmentsJson) as string[];
      } catch {
        segments = [];
      }
      if (!draft) {
        log("warn", "Queued publish job missing draft", { jobId: job.id, draftId: job.draftId });
        this.markFailed(job.id, "Draft missing during publish");
        processed += 1;
        continue;
      }

      log("info", "Processing publish job", {
        jobId: job.id,
        mode: job.mode,
        draftId: job.draftId,
        scheduleId: job.scheduleId,
        segmentCount: segments.length
      });

      db.prepare(
        "UPDATE publish_jobs SET status = 'publishing', started_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(new Date().toISOString(), job.id);

      try {
        const settings = this.settings.getSettings();
        const connection = this.settings.getThreadsConnection();
        const segments = JSON.parse(job.segmentsJson) as string[];
        const schedule = job.scheduleId ? this.schedules.getSchedule(job.scheduleId) : null;

        if (settings.dryRunMode || !connection?.accessToken) {
          log("info", "Simulating publish job", {
            jobId: job.id,
            dryRunMode: settings.dryRunMode,
            hasConnection: Boolean(connection?.accessToken)
          });
          this.markCompleted(job.id, "simulated", {
            providerPostId: `sim-${job.id.slice(0, 8)}`,
            publishedUrl: "",
            errorMessage: settings.dryRunMode
              ? "Dry-run mode is enabled. No live post was sent."
              : "Threads account is not connected yet."
          });
        } else if (schedule && !schedule.autoPublish) {
          log("info", "Simulating scheduled publish because auto-publish is disabled", {
            jobId: job.id,
            scheduleId: schedule.id
          });
          this.markCompleted(job.id, "simulated", {
            providerPostId: `hold-${job.id.slice(0, 8)}`,
            publishedUrl: "",
            errorMessage: "Schedule fired, but auto-publish is disabled for this schedule."
          });
        } else {
          log("info", "Attempting live Threads publish", {
            jobId: job.id,
            draftId: draft.id,
            segmentCount: segments.length
          });
          const result = await this.threads.publishThread(connection.accessToken, segments);
          this.markCompleted(job.id, "published", {
            providerPostId: result.postId,
            publishedUrl: result.permalink,
            errorMessage: ""
          });
          log("info", "Publish job completed", {
            jobId: job.id,
            providerPostId: result.postId,
            publishedUrl: result.permalink
          });
        }
      } catch (error) {
        log("error", "Publish job failed", {
          jobId: job.id,
          error: error instanceof Error ? error.message : String(error)
        });
        this.markFailed(job.id, error instanceof Error ? error.message : "Unknown publish error");
      }

      processed += 1;
    }

    return processed;
  }

  private markCompleted(
    id: string,
    status: Extract<JobStatus, "published" | "simulated">,
    input: { providerPostId: string; publishedUrl: string; errorMessage: string }
  ): void {
    db.prepare(
      `
        UPDATE publish_jobs
        SET status = ?, provider_post_id = ?, published_url = ?, error_message = ?, finished_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
    ).run(status, input.providerPostId, input.publishedUrl, input.errorMessage, new Date().toISOString(), id);
  }

  private markFailed(id: string, message: string): void {
    db.prepare(
      `
        UPDATE publish_jobs
        SET status = 'failed', error_message = ?, finished_at = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `
    ).run(message, new Date().toISOString(), id);
  }
}
