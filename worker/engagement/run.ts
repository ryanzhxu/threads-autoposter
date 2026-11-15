import type { AsyncSettingsRepository } from "../../src/ports/async-publishing.js";
import type { D1EngagementRepository } from "./repository.js";
import type { AnthropicEngagementClient } from "./anthropic.js";
import type { ResendClient, DigestItem } from "./resend.js";

export interface EngagementRunResult {
  ran: boolean;
  sent: boolean;
  reason?: string;
  surfacedCount?: number;
  surfaced?: DigestItem[];
}

export async function runDailyEngagement(deps: {
  settings: AsyncSettingsRepository;
  repo: D1EngagementRepository;
  anthropic: AnthropicEngagementClient;
  resend: ResendClient;
  nowIso: string;
}): Promise<EngagementRunResult> {
  const settings = await deps.settings.getSettings();
  if (!settings.engagementEnabled) return { ran: false, sent: false, reason: "disabled" };

  if (!deps.resend.configured) return { ran: false, sent: false, reason: "not_connected" };

  const discovered = await deps.anthropic.discoverCandidates();
  for (const candidate of discovered) {
    await deps.repo.createCandidateIfNew({ source: "search", postUrl: candidate.postUrl, postTextSnapshot: candidate.snippet, discoveredAt: deps.nowIso });
  }

  const pending = await deps.repo.listPending();
  const toSurface: Array<{ id: string } & DigestItem> = [];
  for (const candidate of pending) {
    const screened = await deps.anthropic.screenForDigest({ postText: candidate.postTextSnapshot });
    if (!screened.interesting || !screened.summary) {
      await deps.repo.markStatus(candidate.id, "skipped_not_relevant");
      continue;
    }
    toSurface.push({ id: candidate.id, postUrl: candidate.postUrl, summary: screened.summary });
  }

  if (toSurface.length === 0) return { ran: true, sent: false, reason: "no_relevant_candidate" };

  try {
    await deps.resend.sendDigest(toSurface.map(({ postUrl, summary }) => ({ postUrl, summary })));
  } catch (error) {
    // Deliberately do not mark anything surfaced here - these candidates stay
    // 'new' so the next run retries them, instead of silently losing a find
    // because the email happened to fail that one time.
    const message = error instanceof Error ? error.message : String(error);
    return { ran: true, sent: false, reason: message };
  }

  for (const item of toSurface) {
    await deps.repo.markSurfaced(item.id, { summary: item.summary, surfacedAt: deps.nowIso });
  }

  const surfaced = toSurface.map(({ postUrl, summary }) => ({ postUrl, summary }));
  return { ran: true, sent: true, surfacedCount: surfaced.length, surfaced };
}
