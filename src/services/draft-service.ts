import { randomUUID } from "node:crypto";
import { db } from "../db/database.js";
import { normalizeHashtags, slugTitleFromBody } from "../lib/text.js";
import type { Draft, DraftGenerationMode } from "../types/domain.js";

function mapDraft(row: Record<string, unknown>): Draft {
  return {
    id: String(row.id),
    title: String(row.title),
    prompt: String(row.prompt),
    status: row.status === "ready" ? "ready" : "draft",
    body: String(row.body),
    hashtags: String(row.hashtags),
    sourceUrl: String(row.source_url),
    audience: String(row.audience),
    tone: String(row.tone),
    notes: String(row.notes),
    generationMode: String(row.generation_mode || "manual") as DraftGenerationMode,
    generationDetail: String(row.generation_detail || ""),
    lastGeneratedAt: row.last_generated_at ? String(row.last_generated_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export class DraftService {
  listDrafts(): Draft[] {
    const rows = db.prepare("SELECT * FROM drafts ORDER BY updated_at DESC").all() as Record<string, unknown>[];
    return rows.map(mapDraft);
  }

  getDraft(id: string): Draft | null {
    const row = db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? mapDraft(row) : null;
  }

  saveDraft(input: {
    id?: string;
    title?: string;
    prompt?: string;
    body: string;
    hashtags?: string;
    sourceUrl?: string;
    audience?: string;
    tone?: string;
    notes?: string;
    status?: "draft" | "ready";
    generationMode?: DraftGenerationMode;
    generationDetail?: string;
  }): Draft {
    const existing = input.id ? this.getDraft(input.id) : null;
    const id = existing?.id ?? randomUUID();
    const title = (input.title?.trim() || slugTitleFromBody(input.body)).slice(0, 120);
    const generationMode = input.generationMode ?? existing?.generationMode ?? "manual";
    const generationDetail = input.generationDetail ?? existing?.generationDetail ?? "";

    db.prepare(
      `
        INSERT INTO drafts (
          id, title, prompt, status, body, hashtags, source_url, audience, tone, notes,
          generation_mode, generation_detail, last_generated_at, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          prompt = excluded.prompt,
          status = excluded.status,
          body = excluded.body,
          hashtags = excluded.hashtags,
          source_url = excluded.source_url,
          audience = excluded.audience,
          tone = excluded.tone,
          notes = excluded.notes,
          generation_mode = excluded.generation_mode,
          generation_detail = excluded.generation_detail,
          last_generated_at = COALESCE(excluded.last_generated_at, drafts.last_generated_at),
          updated_at = excluded.updated_at
      `
    ).run(
      id,
      title,
      input.prompt?.trim() ?? existing?.prompt ?? "",
      input.status ?? (input.body.trim() ? "ready" : "draft"),
      input.body.trim(),
      normalizeHashtags(input.hashtags ?? existing?.hashtags ?? ""),
      input.sourceUrl?.trim() ?? existing?.sourceUrl ?? "",
      input.audience?.trim() ?? existing?.audience ?? "",
      input.tone?.trim() ?? existing?.tone ?? "",
      input.notes?.trim() ?? existing?.notes ?? "",
      generationMode,
      generationDetail.trim(),
      input.status === "ready" ? new Date().toISOString() : existing?.lastGeneratedAt ?? null
    );

    return this.getDraft(id) as Draft;
  }

  deleteDraft(id: string): void {
    db.prepare("DELETE FROM drafts WHERE id = ?").run(id);
  }

  getSegments(draftId: string): string[] | null {
    const draft = this.getDraft(draftId);
    if (!draft) {
      return null;
    }
    return splitThreadSegments(draft.body, draft.hashtags);
  }
}
