import type { AsyncSettingsRepository } from "../../src/ports/async-publishing.js";
import type { D1EngagementRepository } from "./repository.js";
import type { AnthropicEngagementClient } from "./anthropic.js";
import type { WorkerThreadsClient } from "../threads.js";
import type { SocialApiClient } from "./socialapi.js";
import type { TrafficRepository } from "../traffic/repository.js";

export const ENGAGEMENT_APP_SLUGS = ["quirky", "maplebenefits", "vancouverbusmap", "courtly", "neonkeep", "personality"] as const;

export interface EngagementRunResult {
  ran: boolean;
  sent: boolean;
  reason?: string;
}

// Threads' real post limit is much higher than this. The goal here is not to stay
// under Threads' limit, it is to keep the automated reply reading like a short,
// organic one-liner rather than a canned paragraph.
const MAX_REPLY_LENGTH = 450;
// Content-level backstop for the excluded-apps anti-goal: independent of which
// slug the model picked, the reply text itself must never namedrop either app.
const EXCLUDED_APP_TERMS = ["formfill", "ledgerline"];

/** Returns a reason the reply must not be published, or null if it passes every check. */
function invalidReplyReason(replyText: string, appName: string): string | null {
  if (replyText.length > MAX_REPLY_LENGTH) {
    return `reply text is ${replyText.length} characters, over the ${MAX_REPLY_LENGTH} cap`;
  }
  if (!appName || !replyText.toLowerCase().includes(appName.toLowerCase())) {
    return `reply text does not mention the app it is supposed to be about ("${appName}")`;
  }
  if (/https?:\/\//i.test(replyText)) {
    return "reply text contains a link";
  }
  const loweredReply = replyText.toLowerCase();
  for (const term of EXCLUDED_APP_TERMS) {
    if (loweredReply.includes(term)) return `reply text mentions the excluded app "${term}"`;
  }
  return null;
}

export async function runDailyEngagement(deps: {
  settings: AsyncSettingsRepository;
  repo: D1EngagementRepository;
  anthropic: AnthropicEngagementClient;
  threads: WorkerThreadsClient;
  socialApi: SocialApiClient;
  products: TrafficRepository;
  nowIso: string;
}): Promise<EngagementRunResult> {
  const settings = await deps.settings.getSettings();
  if (!settings.engagementEnabled) return { ran: false, sent: false, reason: "disabled" };

  // hasRepliedToday's contract is a 'YYYY-MM-DD' date, not a full ISO timestamp -
  // the repository compares it against SQLite's date(replied_at), which always
  // yields just the date portion.
  const alreadySentToday = await deps.repo.hasRepliedToday(deps.nowIso.slice(0, 10));
  if (alreadySentToday) return { ran: false, sent: false, reason: "already_sent_today" };

  // Sending goes through SocialAPI now, not the Threads OAuth connection -
  // reusing "not_connected" as the reason string since the meaning (nothing is
  // hooked up to actually send) hasn't changed, only which thing is checked.
  if (!deps.socialApi.configured) return { ran: false, sent: false, reason: "not_connected" };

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
    let resolvedId: string | null;
    try {
      resolvedId = await deps.threads.resolvePostId(candidate.postUrl);
    } catch (error) {
      // resolvePostId throws (rather than returning null) when the app config is
      // missing, or on a 200 response with no `id` field. Either way, a thrown
      // error must never leave this row unmarked - listPending() would keep
      // returning the same row first on every future run, blocking everything
      // behind it forever.
      const message = error instanceof Error ? error.message : String(error);
      await deps.repo.markStatus(candidate.id, "failed", message);
      continue;
    }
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

    const replyText = screened.replyText ?? "";
    const chosenApp = apps.find((app) => app.slug === screened.appSlug);
    // apps may not contain the chosen slug in some edge cases (e.g. the Anthropic
    // client not constraining its own output) - fall back to the slug itself so
    // the name check still means something rather than silently no-opping.
    const appName = chosenApp?.name ?? screened.appSlug ?? "";
    const invalidReason = invalidReplyReason(replyText, appName);
    if (invalidReason) {
      await deps.repo.markStatus(candidate.id, "skipped_not_relevant", invalidReason);
      continue;
    }

    let published: { postId: string; permalink: string };
    try {
      published = await deps.socialApi.publishReply(resolvedId, replyText);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await deps.repo.markStatus(candidate.id, "failed", message);
      return { ran: true, sent: false, reason: "failed" };
    }

    await deps.repo.markReplied(candidate.id, {
      repliedAppSlug: screened.appSlug ?? "",
      replyText,
      providerReplyId: published.postId,
      repliedAt: deps.nowIso
    });
    return { ran: true, sent: true };
  }

  return { ran: true, sent: false, reason: "no_relevant_candidate" };
}
