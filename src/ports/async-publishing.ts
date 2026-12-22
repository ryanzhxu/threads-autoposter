import type { AppSettings, Connection, Draft, PublishJob, PublishJobWithDraft, Schedule, ScheduleType, ScheduleWithDraft } from "../types/domain.js";

export interface AsyncDraftRepository {
  listDrafts(): Promise<Draft[]>;
  getDraft(id: string): Promise<Draft | null>;
  saveDraft(input: { id?: string; title?: string; prompt?: string; body: string; hashtags?: string; sourceUrl?: string; audience?: string; tone?: string; notes?: string; status?: "draft" | "ready"; generationMode?: Draft["generationMode"]; generationDetail?: string }): Promise<Draft>;
  deleteDraft(id: string): Promise<void>;
}

export interface AsyncScheduleRepository {
  listSchedules(): Promise<ScheduleWithDraft[]>;
  getSchedule(id: string): Promise<Schedule | null>;
  createSchedule(input: { draftId: string; label: string; scheduleType: ScheduleType; runAt?: string | null; weekdays?: string; timeOfDay?: string; timeZone: string; autoPublish: boolean }): Promise<Schedule>;
  getDueSchedules(nowIso: string): Promise<Schedule[]>;
  markEnqueued(schedule: Schedule, queuedAt: string): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
}

export interface AsyncSettingsRepository {
  getSettings(): Promise<AppSettings>;
  saveSettings(input: AppSettings): Promise<void>;
  getThreadsConnection(): Promise<Connection | null>;
  saveThreadsConnection(input: { accountId: string; accountName: string; accessToken: string; refreshToken?: string; tokenExpiresAt?: string | null; scopes: string; metadata?: Record<string, unknown> }): Promise<Connection>;
  clearThreadsConnection(): Promise<void>;
}

export interface PublishJobRepository {
  createJob(input: { id: string; draftId: string; scheduleId?: string | null; contentSnapshot: string; segmentsJson: string; hashtagsSnapshot?: string | null; mediaUrlSnapshot?: string | null; mode: "manual" | "scheduled"; scheduledFor?: string | null }): Promise<PublishJob>;
  getJob(id: string): Promise<PublishJob | null>;
  listRecentJobs(limit: number): Promise<PublishJobWithDraft[]>;
  claimJob(id: string, startedAt: string, staleBefore: string): Promise<boolean>;
  markCompleted(id: string, status: "published" | "simulated", input: { providerPostId: string; publishedUrl: string; errorMessage: string; finishedAt: string }): Promise<void>;
  markFailed(id: string, message: string, finishedAt: string): Promise<void>;
}

export interface AsyncThreadsPublisher {
  publishThread(accessToken: string, segments: string[], mediaUrl: string | undefined, topicTag: string): Promise<{ postId: string; permalink: string }>;
}
