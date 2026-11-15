import type { D1Database } from "../types.js";

export type EngagementCandidateStatus = "new" | "skipped_not_relevant" | "replied" | "failed";

export interface EngagementCandidate {
  id: string;
  source: "search" | "manual";
  postUrl: string;
  postTextSnapshot: string;
  discoveredAt: string;
  status: EngagementCandidateStatus;
  summary: string;
  surfacedAt: string | null;
  errorMessage: string;
}

export interface SurfacedPost {
  postUrl: string;
  summary: string;
  draftReply?: string;
}

export interface EngagementRun {
  id: string;
  ranAt: string;
  outcome: string;
  surfacedPosts: SurfacedPost[];
}

function mapCandidate(row: Record<string, unknown>): EngagementCandidate {
  return {
    id: String(row.id),
    source: row.source === "manual" ? "manual" : "search",
    postUrl: String(row.post_url),
    postTextSnapshot: String(row.post_text_snapshot ?? ""),
    discoveredAt: String(row.discovered_at),
    status: String(row.status) as EngagementCandidateStatus,
    summary: String(row.summary ?? ""),
    surfacedAt: row.surfaced_at ? String(row.surfaced_at) : null,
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

  async markStatus(id: string, status: EngagementCandidateStatus, errorMessage?: string): Promise<void> {
    await this.db.prepare("UPDATE engagement_candidates SET status = ?, error_message = ? WHERE id = ?").bind(status, errorMessage ?? "", id).run();
  }

  /** Stores 'replied' in the DB (the CHECK constraint predates this feature's pivot away from
   * sending real replies) but means "included in a sent digest email" here. */
  async markSurfaced(id: string, input: { summary: string; surfacedAt: string }): Promise<void> {
    await this.db
      .prepare(`UPDATE engagement_candidates SET status = 'replied', summary = ?, surfaced_at = ? WHERE id = ?`)
      .bind(input.summary, input.surfacedAt, id)
      .run();
  }

  async listRecent(limit: number): Promise<EngagementCandidate[]> {
    const result = await this.db.prepare("SELECT * FROM engagement_candidates ORDER BY discovered_at DESC LIMIT ?").bind(limit).all<Record<string, unknown>>();
    return result.results.map(mapCandidate);
  }

  /** One row per day's cron tick that actually ran, logged unconditionally - including
   * "disabled" or "no_relevant_candidate" days - so /engagement shows what happened every
   * day, not just the single most recent outcome. */
  async recordRun(input: { ranAt: string; outcome: string; surfacedPosts: SurfacedPost[] }): Promise<void> {
    await this.db
      .prepare("INSERT INTO engagement_runs (id, ran_at, outcome, surfaced_posts) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), input.ranAt, input.outcome, JSON.stringify(input.surfacedPosts))
      .run();
  }

  async listRecentRuns(limit: number): Promise<EngagementRun[]> {
    const result = await this.db.prepare("SELECT * FROM engagement_runs ORDER BY ran_at DESC LIMIT ?").bind(limit).all<Record<string, unknown>>();
    return result.results.map((row) => ({
      id: String(row.id),
      ranAt: String(row.ran_at),
      outcome: String(row.outcome),
      surfacedPosts: JSON.parse(String(row.surfaced_posts || "[]")) as SurfacedPost[]
    }));
  }
}
