import type { AsyncSettingsRepository } from "../../src/ports/async-publishing.js";
import type { D1EngagementRepository } from "./repository.js";
import type { AnthropicEngagementClient } from "./anthropic.js";
import type { WorkerThreadsClient } from "../threads.js";
import type { TrafficRepository } from "../traffic/repository.js";

export const ENGAGEMENT_APP_SLUGS = ["quirky", "maplebenefits", "vancouverbusmap", "courtly", "neonkeep", "personality"] as const;

export interface EngagementRunResult {
  ran: boolean;
  sent: boolean;
  reason?: string;
}

export async function runDailyEngagement(deps: {
  settings: AsyncSettingsRepository;
  repo: D1EngagementRepository;
  anthropic: AnthropicEngagementClient;
  threads: WorkerThreadsClient;
  products: TrafficRepository;
  nowIso: string;
}): Promise<EngagementRunResult> {
  const settings = await deps.settings.getSettings();
  if (!settings.engagementEnabled) return { ran: false, sent: false, reason: "disabled" };

  const alreadySentToday = await deps.repo.hasRepliedToday(deps.nowIso);
  if (alreadySentToday) return { ran: false, sent: false, reason: "already_sent_today" };

  const connection = await deps.settings.getThreadsConnection();
  if (!connection) return { ran: false, sent: false, reason: "not_connected" };

  const discovered = await deps.anthropic.discoverCandidates();
  for (const candidate of discovered) {
    await deps.repo.createCandidateIfNew({ source: "search", postUrl: candidate.postUrl, postTextSnapshot: candidate.snippet, discoveredAt: deps.nowIso });
  }

  const allProducts = await deps.products.listProducts();
  const apps = allProducts
    .filter((product) => (ENGAGEMENT_APP_SLUGS as readonly string[]).includes(product.slug))
    .map((product) => ({ slug: product.slug, name: product.name, url: product.url, positioning: product.positioning }));

  const pending = await deps.repo.listPending();
  for (const candidate of pending) {
    const resolvedId = await deps.threads.resolvePostId(candidate.postUrl);
    if (!resolvedId) {
      await deps.repo.markStatus(candidate.id, "failed", "post not resolvable");
      continue;
    }

    await deps.repo.markResolved(candidate.id, resolvedId);

    const screened = await deps.anthropic.screenAndDraft({ postText: candidate.postTextSnapshot, apps });
    if (!screened.relevant) {
      await deps.repo.markStatus(candidate.id, "skipped_not_relevant");
      continue;
    }

    let published: { postId: string; permalink: string };
    try {
      published = await deps.threads.publishReply(connection.accessToken, resolvedId, screened.replyText ?? "");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await deps.repo.markStatus(candidate.id, "blocked_pending_advanced_access", message);
      return { ran: true, sent: false, reason: "blocked_pending_advanced_access" };
    }

    await deps.repo.markReplied(candidate.id, {
      repliedAppSlug: screened.appSlug ?? "",
      replyText: screened.replyText ?? "",
      providerReplyId: published.postId,
      repliedAt: deps.nowIso
    });
    return { ran: true, sent: true };
  }

  return { ran: true, sent: false, reason: "no_relevant_candidate" };
}
