import type { AsyncSettingsRepository } from "../../src/ports/async-publishing.js";
import type { D1EngagementRepository } from "./repository.js";
import type { AnthropicEngagementClient } from "./anthropic.js";
import type { ResendClient, DigestItem } from "./resend.js";
import type { TrafficRepository } from "../traffic/repository.js";

// Apps ok to name in a drafted reply (built with Claude, ok to share). formfill
// and LedgerLine must never be named - excluded by construction, since this is
// an allowlist, not every row in `products`.
export const ENGAGEMENT_APP_SLUGS = ["quirky", "maplebenefits", "vancouverbusmap", "courtly", "neonkeep", "personality"] as const;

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
  products: TrafficRepository;
  nowIso: string;
}): Promise<EngagementRunResult> {
  const settings = await deps.settings.getSettings();
  if (!settings.engagementEnabled) return { ran: false, sent: false, reason: "disabled" };

  if (!deps.resend.configured) return { ran: false, sent: false, reason: "not_connected" };

  const discovered = await deps.anthropic.discoverCandidates();
  for (const candidate of discovered) {
    await deps.repo.createCandidateIfNew({ source: "search", postUrl: candidate.postUrl, postTextSnapshot: candidate.snippet, discoveredAt: deps.nowIso });
  }

  const allProducts = await deps.products.listProducts();
  const apps = allProducts
    .filter((product) => (ENGAGEMENT_APP_SLUGS as readonly string[]).includes(product.slug))
    .map((product) => ({ slug: product.slug, name: product.name, url: product.url, positioning: product.positioning }));

  const pending = await deps.repo.listPending();
  const toSurface: Array<{ id: string } & DigestItem> = [];
  for (const candidate of pending) {
    const screened = await deps.anthropic.screenForDigest({ postText: candidate.postTextSnapshot, apps });
    if (!screened.interesting || !screened.summary) {
      await deps.repo.markStatus(candidate.id, "skipped_not_relevant");
      continue;
    }
    toSurface.push({ id: candidate.id, postUrl: candidate.postUrl, summary: screened.summary, draftReply: screened.draftReply });
  }

  if (toSurface.length === 0) return { ran: true, sent: false, reason: "no_relevant_candidate" };

  const surfaced = toSurface.map(({ postUrl, summary, draftReply }) => ({ postUrl, summary, draftReply }));
  try {
    await deps.resend.sendDigest(surfaced);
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

  return { ran: true, sent: true, surfacedCount: surfaced.length, surfaced };
}
