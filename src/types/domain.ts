export type DraftStatus = "draft" | "ready";
export type DraftGenerationMode = "anthropic" | "fallback" | "manual";
export type ScheduleType = "once" | "daily" | "weekdays" | "weekly";
export type JobStatus = "queued" | "publishing" | "published" | "simulated" | "failed";

export interface Draft {
  id: string;
  title: string;
  prompt: string;
  status: DraftStatus;
  body: string;
  hashtags: string;
  sourceUrl: string;
  audience: string;
  tone: string;
  notes: string;
  generationMode: DraftGenerationMode;
  generationDetail: string;
  lastGeneratedAt: string | null;
  productId: string | null;
  linkId: string | null;
  locale: string;
  approvedAt: string | null;
  approvedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Schedule {
  id: string;
  draftId: string;
  label: string;
  scheduleType: ScheduleType;
  runAt: string | null;
  weekdays: string;
  timeOfDay: string;
  timeZone: string;
  isActive: boolean;
  autoPublish: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleWithDraft extends Schedule {
  draftTitle: string;
}

export interface Connection {
  id: string;
  provider: string;
  accountId: string;
  accountName: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: string | null;
  scopes: string;
  metadataJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublishJob {
  id: string;
  draftId: string;
  scheduleId: string | null;
  contentSnapshot: string;
  segmentsJson: string;
  hashtagsSnapshot: string | null;
  mediaUrlSnapshot: string | null;
  status: JobStatus;
  mode: "manual" | "scheduled";
  errorMessage: string;
  providerPostId: string;
  publishedUrl: string;
  scheduledFor: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublishJobWithDraft extends PublishJob {
  draftTitle: string | null;
}

export interface AppSettings {
  brandName: string;
  brandVoice: string;
  defaultAudience: string;
  defaultTone: string;
  websiteUrl: string;
  callToAction: string;
  signature: string;
  postingGoals: string;
  dryRunMode: boolean;
  engagementEnabled: boolean;
}
