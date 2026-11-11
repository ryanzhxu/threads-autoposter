import type { D1Database } from "../types.js";

export type EngagementCandidateStatus = "new" | "skipped_not_relevant" | "skipped_duplicate" | "blocked_pending_advanced_access" | "replied" | "failed";

export interface EngagementCandidate {
  id: string;
  source: "search" | "manual";
  postUrl: string;
  resolvedPostId: string;
  postTextSnapshot: string;
  discoveredAt: string;
  status: EngagementCandidateStatus;
  repliedAppSlug: string;
  replyText: string;
  providerReplyId: string;
  repliedAt: string | null;
  errorMessage: string;
}

function mapCandidate(row: Record<string, unknown>): EngagementCandidate {
  return {
    id: String(row.id),
    source: row.source === "manual" ? "manual" : "search",
    postUrl: String(row.post_url),
    resolvedPostId: String(row.resolved_post_id ?? ""),
    postTextSnapshot: String(row.post_text_snapshot ?? ""),
    discoveredAt: String(row.discovered_at),
    status: String(row.status) as EngagementCandidateStatus,
    repliedAppSlug: String(row.replied_app_slug ?? ""),
    replyText: String(row.reply_text ?? ""),
    providerReplyId: String(row.provider_reply_id ?? ""),
    repliedAt: row.replied_at ? String(row.replied_at) : null,
    errorMessage: String(row.error_message ?? "")
  };
}

export class D1EngagementRepository {
  constructor(private readonly db: D1Database) {}

  async createCandidateIfNew(input: { source: "search" | "manual"; postUrl: string; postTextSnapshot?: string; discoveredAt: string }): Promise<EngagementCandidate | null> {
    const id = crypto.randomUUID();
    try {
      await this.db
        .prepare(
          `INSERT INTO engagement_candidates (id, source, post_url, post_text_snapshot, discovered_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(id, input.source, input.postUrl, input.postTextSnapshot ?? "", input.discoveredAt)
        .run();
    } catch (error) {
      if (/UNIQUE constraint failed/i.test(String((error as Error)?.message ?? error))) return null;
      throw error;
    }
    const row = await this.db.prepare("SELECT * FROM engagement_candidates WHERE id = ?").bind(id).first<Record<string, unknown>>();
    return row ? mapCandidate(row) : null;
  }

  async listPending(): Promise<EngagementCandidate[]> {
    const result = await this.db
      .prepare(
        `SELECT * FROM engagement_candidates WHERE status = 'new'
         ORDER BY CASE WHEN source = 'manual' THEN 0 ELSE 1 END, discovered_at ASC`
      )
      .all<Record<string, unknown>>();
    return result.results.map(mapCandidate);
  }

  async markResolved(id: string, resolvedPostId: string): Promise<void> {
    await this.db.prepare("UPDATE engagement_candidates SET resolved_post_id = ? WHERE id = ?").bind(resolvedPostId, id).run();
  }

  async markStatus(id: string, status: EngagementCandidateStatus, errorMessage?: string): Promise<void> {
    await this.db.prepare("UPDATE engagement_candidates SET status = ?, error_message = ? WHERE id = ?").bind(status, errorMessage ?? "", id).run();
  }

  async markReplied(id: string, input: { repliedAppSlug: string; replyText: string; providerReplyId: string; repliedAt: string }): Promise<void> {
    await this.db
      .prepare(
        `UPDATE engagement_candidates
         SET status = 'replied', replied_app_slug = ?, reply_text = ?, provider_reply_id = ?, replied_at = ?
         WHERE id = ?`
      )
      .bind(input.repliedAppSlug, input.replyText, input.providerReplyId, input.repliedAt, id)
      .run();
  }

  async listRecent(limit: number): Promise<EngagementCandidate[]> {
    const result = await this.db.prepare("SELECT * FROM engagement_candidates ORDER BY discovered_at DESC LIMIT ?").bind(limit).all<Record<string, unknown>>();
    return result.results.map(mapCandidate);
  }

  async hasRepliedToday(dateIso: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT 1 FROM engagement_candidates WHERE status = 'replied' AND date(replied_at) = ? LIMIT 1")
      .bind(dateIso)
      .first();
    return row !== null;
  }
}
