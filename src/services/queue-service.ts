import { randomUUID } from "node:crypto";
import { db, type DatabaseClient } from "../db/database.js";
import { splitThreadSegments } from "../lib/text.js";
import { log } from "../lib/log.js";
import type {
  DraftRepository,
  ScheduleRepository,
  SettingsRepository,
  SyncPublishJobRepository,
  ThreadsPublisher
} from "../ports/publishing.js";
import type { Draft, PublishJob } from "../types/domain.js";
import { DraftService } from "./draft-service.js";
import { ScheduleService } from "./schedule-service.js";
import { SettingsService } from "./settings-service.js";
import { ThreadsService } from "./threads-service.js";
import { SqlitePublishJobRepository } from "./sqlite-publish-job-repository.js";

export class QueueService {
  constructor(
    private readonly drafts: DraftRepository = new DraftService(),
    private readonly schedules: ScheduleRepository = new ScheduleService(),
    private readonly settings: SettingsRepository = new SettingsService(),
    private readonly threads: ThreadsPublisher = new ThreadsService(),
    private readonly database: DatabaseClient = db,
    private readonly publishJobs: SyncPublishJobRepository = new SqlitePublishJobRepository(database),
    private readonly clock: () => Date = () => new Date(),
    private readonly idGenerator: () => string = randomUUID
  ) {}

  private createJobRecord(input: {
    draft: Draft;
    scheduleId?: string | null;
    mode: "manual" | "scheduled";
    scheduledFor?: string | null;
  }): PublishJob {
    const id = this.idGenerator();
    const segments = splitThreadSegments(input.draft.body, input.draft.hashtags);
    return this.publishJobs.createJob({ id, draftId: input.draft.id, scheduleId: input.scheduleId, contentSnapshot: input.draft.body, segmentsJson: JSON.stringify(segments), mode: input.mode, scheduledFor: input.scheduledFor });
  }

  getJob(id: string): PublishJob | null {
    return this.publishJobs.getJob(id);
  }

  listRecentJobs(limit = 30): PublishJob[] {
    return this.publishJobs.listRecentJobs(limit);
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
    const queuedJobs = this.publishJobs.listQueuedJobs();

    let processed = 0;
    for (const job of queuedJobs) {
      const draft = this.drafts.getDraft(job.draftId);
      let segments: string[] = [];
      try {
        segments = JSON.parse(job.segmentsJson) as string[];
      } catch {
        segments = [];
      }
      if (!draft) {
        log("warn", "Queued publish job missing draft", { jobId: job.id, draftId: job.draftId });
        this.publishJobs.markFailed(job.id, "Draft missing during publish", this.clock().toISOString());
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

      this.publishJobs.markPublishing(job.id, this.clock().toISOString());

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
          this.publishJobs.markCompleted(job.id, "simulated", {
            providerPostId: `sim-${job.id.slice(0, 8)}`,
            publishedUrl: "",
            errorMessage: settings.dryRunMode
              ? "Dry-run mode is enabled. No live post was sent."
              : "Threads account is not connected yet.",
            finishedAt: this.clock().toISOString()
          });
        } else if (schedule && !schedule.autoPublish) {
          log("info", "Simulating scheduled publish because auto-publish is disabled", {
            jobId: job.id,
            scheduleId: schedule.id
          });
          this.publishJobs.markCompleted(job.id, "simulated", {
            providerPostId: `hold-${job.id.slice(0, 8)}`,
            publishedUrl: "",
            errorMessage: "Schedule fired, but auto-publish is disabled for this schedule.",
            finishedAt: this.clock().toISOString()
          });
        } else {
          log("info", "Attempting live Threads publish", {
            jobId: job.id,
            draftId: draft.id,
            segmentCount: segments.length
          });
          const result = await this.threads.publishThread(connection.accessToken, segments);
          this.publishJobs.markCompleted(job.id, "published", {
            providerPostId: result.postId,
            publishedUrl: result.permalink,
            errorMessage: "",
            finishedAt: this.clock().toISOString()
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
        this.publishJobs.markFailed(job.id, error instanceof Error ? error.message : "Unknown publish error", this.clock().toISOString());
      }

      processed += 1;
    }

    return processed;
  }

}
