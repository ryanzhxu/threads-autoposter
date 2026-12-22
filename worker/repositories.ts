import { computeNextRun } from "../src/lib/time.js";
import type { AppSettings, Connection, Draft, PublishJob, PublishJobWithDraft, Schedule, ScheduleType, ScheduleWithDraft } from "../src/types/domain.js";
import type { AsyncDraftRepository, AsyncScheduleRepository, AsyncSettingsRepository, PublishJobRepository } from "../src/ports/async-publishing.js";
import type { D1Database } from "./types.js";

const DEFAULT_SETTINGS: AppSettings = {
  brandName: "Your Brand",
  brandVoice: "Insightful, concise, and useful.",
  defaultAudience: "Founders, operators, and curious builders",
  defaultTone: "Warm and sharp",
  websiteUrl: "https://example.com",
  callToAction: "Invite readers to reply or visit the site for the deeper take.",
  signature: "",
  postingGoals: "Grow authority, start conversations, and drive qualified clicks.",
  dryRunMode: true,
  engagementEnabled: true
};

function mapDraft(row: Record<string, unknown>): Draft {
  return {
    id: String(row.id), title: String(row.title), prompt: String(row.prompt),
    status: row.status === "ready" ? "ready" : "draft", body: String(row.body), hashtags: String(row.hashtags),
    sourceUrl: String(row.source_url), audience: String(row.audience), tone: String(row.tone), notes: String(row.notes),
    generationMode: String(row.generation_mode || "manual") as Draft["generationMode"],
    generationDetail: String(row.generation_detail || ""), lastGeneratedAt: row.last_generated_at ? String(row.last_generated_at) : null,
    productId: row.product_id ? String(row.product_id) : null,
    linkId: row.link_id ? String(row.link_id) : null,
    locale: String(row.locale ?? ""),
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    approvedBy: String(row.approved_by ?? ""),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function mapSchedule(row: Record<string, unknown>): Schedule {
  return {
    id: String(row.id), draftId: String(row.draft_id), label: String(row.label), scheduleType: String(row.schedule_type) as ScheduleType,
    runAt: row.run_at ? String(row.run_at) : null, weekdays: String(row.weekdays), timeOfDay: String(row.time_of_day), timeZone: String(row.time_zone),
    isActive: Number(row.is_active) === 1, autoPublish: Number(row.auto_publish) === 1,
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null, nextRunAt: String(row.next_run_at),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function mapConnection(row: Record<string, unknown> | null): Connection | null {
  if (!row) return null;
  return {
    id: String(row.id), provider: String(row.provider), accountId: String(row.account_id), accountName: String(row.account_name),
    accessToken: String(row.access_token), refreshToken: String(row.refresh_token), tokenExpiresAt: row.token_expires_at ? String(row.token_expires_at) : null,
    scopes: String(row.scopes), metadataJson: String(row.metadata_json), createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function mapJob(row: Record<string, unknown>): PublishJob {
  return {
    id: String(row.id), draftId: String(row.draft_id), scheduleId: row.schedule_id ? String(row.schedule_id) : null,
    contentSnapshot: String(row.content_snapshot), segmentsJson: String(row.segments_json),
    hashtagsSnapshot: row.hashtags_snapshot != null ? String(row.hashtags_snapshot) : null,
    mediaUrlSnapshot: row.media_url_snapshot != null ? String(row.media_url_snapshot) : null,
    status: String(row.status) as PublishJob["status"],
    mode: String(row.mode) as PublishJob["mode"], errorMessage: String(row.error_message), providerPostId: String(row.provider_post_id), publishedUrl: String(row.published_url),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null, startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null, createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  };
}

function mapJobWithDraft(row: Record<string, unknown>): PublishJobWithDraft {
  return { ...mapJob(row), draftTitle: row.draft_title != null ? String(row.draft_title) : null };
}

export class D1DraftRepository implements AsyncDraftRepository {
  constructor(private readonly db: D1Database) {}

  async listDrafts(): Promise<Draft[]> {
    const result = await this.db.prepare("SELECT * FROM drafts ORDER BY updated_at DESC").all<Record<string, unknown>>();
    return result.results.map(mapDraft);
  }

  async getDraft(id: string): Promise<Draft | null> {
    const row = await this.db.prepare("SELECT * FROM drafts WHERE id = ?").bind(id).first<Record<string, unknown>>();
    return row ? mapDraft(row) : null;
  }

  // product_id, link_id, and locale are the draft->link->clicks join the
  // worklist depends on. A caller that omits them (the legacy /drafts/save
  // editor, which only ever sends title/body/etc.) must not wipe them out on
  // an edit, so an UPDATE only overwrites them when the caller actually
  // supplies a value. This means an existing value can no longer be CLEARED
  // by passing null through this method - no caller needs that today, so
  // that tradeoff is accepted rather than worked around.
  async saveDraft(input: { id?: string; title?: string; prompt?: string; body: string; hashtags?: string; sourceUrl?: string; audience?: string; tone?: string; notes?: string; status?: "draft" | "ready"; generationMode?: Draft["generationMode"]; generationDetail?: string; productId?: string | null; linkId?: string | null; locale?: string }): Promise<Draft> {
    const id = input.id ?? crypto.randomUUID();
    const title = input.title?.trim() || input.body.trim().split(/[.!?\n]/)[0]?.slice(0, 72) || "Untitled draft";
    await this.db.prepare(`
      INSERT INTO drafts (id, title, prompt, status, body, hashtags, source_url, audience, tone, notes, generation_mode, generation_detail, last_generated_at, product_id, link_id, locale, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, prompt=excluded.prompt, status=excluded.status, body=excluded.body,
        hashtags=excluded.hashtags, source_url=excluded.source_url, audience=excluded.audience, tone=excluded.tone, notes=excluded.notes, generation_mode=excluded.generation_mode, generation_detail=excluded.generation_detail,
        product_id=COALESCE(excluded.product_id, drafts.product_id), link_id=COALESCE(excluded.link_id, drafts.link_id),
        locale=CASE WHEN excluded.locale = '' THEN drafts.locale ELSE excluded.locale END, approved_at=NULL, approved_by='', updated_at=CURRENT_TIMESTAMP
    `).bind(id, title, input.prompt?.trim() ?? "", input.status ?? (input.body.trim() ? "ready" : "draft"), input.body.trim(), input.hashtags?.trim() ?? "", input.sourceUrl?.trim() ?? "", input.audience?.trim() ?? "", input.tone?.trim() ?? "", input.notes?.trim() ?? "", input.generationMode ?? "manual", input.generationDetail ?? "", input.productId ?? null, input.linkId ?? null, input.locale ?? "").run();
    return (await this.getDraft(id)) as Draft;
  }

  async deleteDraft(id: string): Promise<void> {
    await this.db.prepare("DELETE FROM drafts WHERE id = ?").bind(id).run();
  }

  async approveDraft(id: string, approvedBy: string): Promise<void> {
    await this.db
      .prepare("UPDATE drafts SET approved_at = ?, approved_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(new Date().toISOString(), approvedBy, id)
      .run();
  }

  async revokeApproval(id: string): Promise<void> {
    await this.db
      .prepare("UPDATE drafts SET approved_at = NULL, approved_by = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(id)
      .run();
  }

  // Called immediately after a publish job is created. Approval authorizes ONE
  // publish; the operator's standing rule is that it never carries to the next.
  async consumeApproval(id: string): Promise<void> {
    await this.revokeApproval(id);
  }
}

export class D1ScheduleRepository implements AsyncScheduleRepository {
  constructor(private readonly db: D1Database) {}

  async listSchedules(): Promise<ScheduleWithDraft[]> {
    const result = await this.db.prepare(`SELECT schedules.*, drafts.title AS draft_title FROM schedules JOIN drafts ON drafts.id = schedules.draft_id ORDER BY schedules.next_run_at ASC`).all<Record<string, unknown>>();
    return result.results.map((row) => ({ ...mapSchedule(row), draftTitle: String(row.draft_title) }));
  }

  async getSchedule(id: string): Promise<Schedule | null> {
    const row = await this.db.prepare("SELECT * FROM schedules WHERE id = ?").bind(id).first<Record<string, unknown>>();
    return row ? mapSchedule(row) : null;
  }

  async createSchedule(input: { draftId: string; label: string; scheduleType: ScheduleType; runAt?: string | null; weekdays?: string; timeOfDay?: string; timeZone: string; autoPublish: boolean }): Promise<Schedule> {
    const id = crypto.randomUUID();
    const nextRunAt = computeNextRun(input);
    await this.db.prepare(`
      INSERT INTO schedules (id, draft_id, label, schedule_type, run_at, weekdays, time_of_day, time_zone, is_active, auto_publish, last_run_at, next_run_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).bind(id, input.draftId, input.label.trim(), input.scheduleType, input.runAt ?? null, input.weekdays ?? "", input.timeOfDay ?? "", input.timeZone, input.autoPublish ? 1 : 0, nextRunAt).run();
    return (await this.getSchedule(id)) as Schedule;
  }

  async getDueSchedules(nowIso: string): Promise<Schedule[]> {
    const result = await this.db.prepare("SELECT * FROM schedules WHERE is_active = 1 AND next_run_at <= ? ORDER BY next_run_at ASC").bind(nowIso).all<Record<string, unknown>>();
    return result.results.map(mapSchedule);
  }

  async markEnqueued(schedule: Schedule, queuedAt: string): Promise<void> {
    if (schedule.scheduleType === "once") {
      await this.db.prepare("UPDATE schedules SET is_active = 0, last_run_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(queuedAt, schedule.id).run();
      return;
    }
    const nextRunAt = computeNextRun({ scheduleType: schedule.scheduleType, weekdays: schedule.weekdays, timeOfDay: schedule.timeOfDay, timeZone: schedule.timeZone, fromDate: new Date(new Date(queuedAt).getTime() + 60_000).toISOString() });
    await this.db.prepare("UPDATE schedules SET last_run_at = ?, next_run_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(queuedAt, nextRunAt, schedule.id).run();
  }

  async deleteSchedule(id: string): Promise<void> {
    await this.db.prepare("DELETE FROM schedules WHERE id = ?").bind(id).run();
  }
}

export class D1SettingsRepository implements AsyncSettingsRepository {
  constructor(private readonly db: D1Database, private readonly defaultDryRun = true) {}

  async getSettings(): Promise<AppSettings> {
    const result = await this.db.prepare("SELECT key, value FROM app_settings").all<{ key: string; value: string }>();
    const settings = { ...DEFAULT_SETTINGS, dryRunMode: this.defaultDryRun };
    for (const row of result.results) {
      if (row.key === "dryRunMode") settings.dryRunMode = row.value === "true";
      else if (row.key === "engagementEnabled") settings.engagementEnabled = row.value === "true";
      else if (row.key in settings) (settings as unknown as Record<string, string>)[row.key] = row.value;
    }
    return settings;
  }

  async saveSettings(input: AppSettings): Promise<void> {
    const entries = Object.entries({ ...input, dryRunMode: input.dryRunMode ? "true" : "false", engagementEnabled: input.engagementEnabled ? "true" : "false" });
    await this.db.batch(entries.map(([key, value]) => this.db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`).bind(key, value)));
  }

  async getThreadsConnection(): Promise<Connection | null> {
    const row = await this.db.prepare("SELECT * FROM connections WHERE provider = 'threads' ORDER BY updated_at DESC LIMIT 1").first<Record<string, unknown>>();
    return mapConnection(row);
  }

  async saveThreadsConnection(input: { accountId: string; accountName: string; accessToken: string; refreshToken?: string; tokenExpiresAt?: string | null; scopes: string; metadata?: Record<string, unknown> }): Promise<Connection> {
    const existing = await this.getThreadsConnection();
    const id = existing?.id ?? crypto.randomUUID();
    await this.db.prepare(`
      INSERT INTO connections (id, provider, account_id, account_name, access_token, refresh_token, token_expires_at, scopes, metadata_json, created_at, updated_at)
      VALUES (?, 'threads', ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET account_id=excluded.account_id, account_name=excluded.account_name, access_token=excluded.access_token,
        refresh_token=excluded.refresh_token, token_expires_at=excluded.token_expires_at, scopes=excluded.scopes, metadata_json=excluded.metadata_json, updated_at=excluded.updated_at
    `).bind(id, input.accountId, input.accountName, input.accessToken, input.refreshToken ?? "", input.tokenExpiresAt ?? null, input.scopes, JSON.stringify(input.metadata ?? {})).run();
    return (await this.getThreadsConnection()) as Connection;
  }

  async clearThreadsConnection(): Promise<void> {
    await this.db.prepare("DELETE FROM connections WHERE provider = 'threads'").run();
  }
}

export class D1PublishJobRepository implements PublishJobRepository {
  constructor(private readonly db: D1Database) {}

  async createJob(input: { id: string; draftId: string; scheduleId?: string | null; contentSnapshot: string; segmentsJson: string; hashtagsSnapshot?: string | null; mediaUrlSnapshot?: string | null; mode: "manual" | "scheduled"; scheduledFor?: string | null }): Promise<PublishJob> {
    await this.db.prepare(`
      INSERT INTO publish_jobs (id, draft_id, schedule_id, content_snapshot, segments_json, hashtags_snapshot, media_url_snapshot, status, mode, error_message, provider_post_id, published_url, scheduled_for, started_at, finished_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, '', '', '', ?, NULL, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).bind(input.id, input.draftId, input.scheduleId ?? null, input.contentSnapshot, input.segmentsJson, input.hashtagsSnapshot ?? null, input.mediaUrlSnapshot ?? null, input.mode, input.scheduledFor ?? null).run();
    return (await this.getJob(input.id)) as PublishJob;
  }

  async getJob(id: string): Promise<PublishJob | null> {
    const row = await this.db.prepare("SELECT * FROM publish_jobs WHERE id = ?").bind(id).first<Record<string, unknown>>();
    return row ? mapJob(row) : null;
  }

  async listRecentJobs(limit: number): Promise<PublishJobWithDraft[]> {
    const result = await this.db.prepare(`
      SELECT publish_jobs.*, drafts.title AS draft_title
      FROM publish_jobs
      LEFT JOIN drafts ON drafts.id = publish_jobs.draft_id
      ORDER BY publish_jobs.created_at DESC LIMIT ?
    `).bind(limit).all<Record<string, unknown>>();
    return result.results.map(mapJobWithDraft);
  }

  async claimJob(id: string, startedAt: string, staleBefore: string): Promise<boolean> {
    const result = await this.db.prepare(`UPDATE publish_jobs SET status='publishing', started_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND (status='queued' OR (status='publishing' AND julianday(started_at) < julianday(?)))`).bind(startedAt, id, staleBefore).run();
    return Number(result.meta?.changes ?? 0) > 0;
  }

  async markCompleted(id: string, status: "published" | "simulated", input: { providerPostId: string; publishedUrl: string; errorMessage: string; finishedAt: string }): Promise<void> {
    await this.db.prepare("UPDATE publish_jobs SET status=?, provider_post_id=?, published_url=?, error_message=?, finished_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status, input.providerPostId, input.publishedUrl, input.errorMessage, input.finishedAt, id).run();
  }

  async markFailed(id: string, message: string, finishedAt: string): Promise<void> {
    await this.db.prepare("UPDATE publish_jobs SET status='failed', error_message=?, finished_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(message, finishedAt, id).run();
  }

  // Compensating delete for enqueueJob: if consumeApproval fails after the job
  // row is created, the row must not outlive the approval it was created
  // against, or it becomes a "queued" job nothing will ever pick up.
  async deleteJob(id: string): Promise<void> {
    await this.db.prepare("DELETE FROM publish_jobs WHERE id = ?").bind(id).run();
  }
}
