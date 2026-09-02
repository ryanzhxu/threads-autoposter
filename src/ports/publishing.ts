import type { AppSettings, Connection, Draft, JobStatus, PublishJob, Schedule } from "../types/domain.js";

export interface DraftRepository {
  getDraft(id: string): Draft | null;
}

export interface ScheduleRepository {
  getDueSchedules(nowIso: string): Schedule[];
  getSchedule(id: string): Schedule | null;
  markEnqueued(schedule: Schedule, queuedAt: string): void;
}

export interface SettingsRepository {
  getSettings(): AppSettings;
  getThreadsConnection(): Connection | null;
}

export interface ThreadsPublisher {
  publishThread(accessToken: string, segments: string[], mediaUrl?: string): Promise<{ postId: string; permalink: string }>;
}

export interface SyncPublishJobRepository {
  createJob(input: { id: string; draftId: string; scheduleId?: string | null; contentSnapshot: string; segmentsJson: string; mode: "manual" | "scheduled"; scheduledFor?: string | null }): PublishJob;
  getJob(id: string): PublishJob | null;
  listRecentJobs(limit: number): PublishJob[];
  listQueuedJobs(): PublishJob[];
  markPublishing(id: string, startedAt: string): void;
  markCompleted(id: string, status: Extract<JobStatus, "published" | "simulated">, input: { providerPostId: string; publishedUrl: string; errorMessage: string; finishedAt: string }): void;
  markFailed(id: string, message: string, finishedAt: string): void;
}
