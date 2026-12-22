import { normalizeHashtags, slugTitleFromBody, splitThreadSegments } from "../src/lib/text.js";
import { renderComposePage } from "../src/views/compose.js";
import { renderDashboardPage, renderDraftsPage, renderPage, renderSettingsPage, type NeedsApprovalProjectGroup } from "../src/views/render.js";
import { renderScheduledHistoryPage } from "../src/views/scheduled-history.js";
import { renderEngagementPage } from "../src/views/engagement.js";
import { renderLinksPage, renderProductsPage, renderTrafficPage } from "../src/views/traffic.js";
import { renderDeployedAppsPage, renderDeployedAppDetailPage, type DeployedAppsProjectGroup } from "../src/views/deployed-apps.js";
import type { AppSettings, Draft, Schedule } from "../src/types/domain.js";
import { D1DraftRepository, D1PublishJobRepository, D1ScheduleRepository, D1SettingsRepository } from "./repositories.js";
import { WorkerThreadsClient } from "./threads.js";
import { TrafficRepository, type Product } from "./traffic/repository.js";
import { pollAllTrafficSources } from "./traffic/poll.js";
import { LinkRepository, handleShortLinkRedirect } from "./links.js";
import { checkAdmin, isPublicPath } from "./admin-gate.js";
import { D1EngagementRepository } from "./engagement/repository.js";
import { AnthropicEngagementClient } from "./engagement/anthropic.js";
import { ResendClient } from "./engagement/resend.js";
import { runDailyEngagement } from "./engagement/run.js";
import { listDeployedApps, type DeployedApp } from "./deployed-apps/cloudflare.js";
import type { D1Database, Env, MessageBatch } from "./types.js";

const cookieName = "threads_oauth_state";
/** Renew the Threads token once it is inside this much of its expiry. */
const RENEW_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;

function redirect(path: string): Response {
  return new Response(null, { status: 302, headers: { location: path } });
}

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
}

function form(request: Request): Promise<URLSearchParams> {
  return request.formData().then((data) => {
    const result = new URLSearchParams();
    data.forEach((value, key) => result.set(key, String(value)));
    return result;
  });
}

function getCookie(request: Request, name: string): string | undefined {
  const value = request.headers.get("cookie")?.split(";").map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : undefined;
}

function appSettingsFromForm(input: URLSearchParams): AppSettings {
  return {
    brandName: input.get("brandName") ?? "Your Brand", brandVoice: input.get("brandVoice") ?? "", defaultAudience: input.get("defaultAudience") ?? "",
    defaultTone: input.get("defaultTone") ?? "", websiteUrl: input.get("websiteUrl") ?? "", callToAction: input.get("callToAction") ?? "",
    signature: input.get("signature") ?? "", postingGoals: input.get("postingGoals") ?? "", dryRunMode: input.has("dryRunMode"),
    // Placeholder only — the main settings form has no engagementEnabled checkbox.
    // POST /settings below overrides this with the current persisted value so
    // saving this form never flips engagement on/off as a side effect.
    engagementEnabled: false
  };
}

function fallbackDraft(topic: string, audience: string, settings: AppSettings, prompt: string) {
  const lead = topic.trim() || "A smart update worth sharing";
  const body = [`${lead}`, `A quick take for ${audience || settings.defaultAudience}: the interesting part is not just the headline, but what it changes in practice.`, `My angle: ship the smaller useful version first, learn from the replies, then turn the best response into the next post.`, settings.callToAction].filter(Boolean).join("\n\n");
  return { title: `${slugTitleFromBody(body)} (${settings.defaultTone})`, body, hashtags: normalizeHashtags("#threads #buildinpublic #ai"), prompt, generationMode: "fallback" as const, generationDetail: "No Anthropic API key configured." };
}

async function generateDraft(input: { topic: string; sourceUrl: string; audience: string; tone: string; notes: string }, settings: AppSettings, env: Env) {
  const prompt = [`You are writing a Threads post for a brand.`, `Brand: ${settings.brandName}`, `Brand voice: ${settings.brandVoice}`, `Audience: ${input.audience || settings.defaultAudience}`, `Tone: ${input.tone || settings.defaultTone}`, `Goals: ${settings.postingGoals}`, `Website: ${settings.websiteUrl}`, `CTA preference: ${settings.callToAction}`, `Topic: ${input.topic}`, input.sourceUrl ? `Source URL: ${input.sourceUrl}` : "", input.notes ? `Extra notes: ${input.notes}` : "", `Respond with ONLY a JSON object (no prose, no markdown fence, no commentary before or after it) with keys title, body, hashtags. hashtags must be a single string of space-separated tags (e.g. "#tag1 #tag2"), not an array.`].filter(Boolean).join("\n");
  if (!env.ANTHROPIC_API_KEY) return fallbackDraft(input.topic, input.audience, settings, prompt);
  const model = env.ANTHROPIC_MODEL ?? "claude-sonnet-5";
  const response = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 1024, messages: [{ role: "user", content: prompt }] }) });
  if (!response.ok) throw new Error(`Anthropic generation failed: ${response.status}`);
  const data = await response.json() as { content?: Array<{ type?: string; text?: string }> };
  const raw = data.content?.find((block) => block.type === "text")?.text ?? "";
  // The model sometimes wraps the object in a code fence or adds a line of
  // commentary around it despite being told not to - pull out the {...}
  // block itself rather than assuming the whole response is bare JSON.
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as { title?: string; body?: string; hashtags?: string | string[] };
    if (!parsed.body?.trim()) return fallbackDraft(input.topic, input.audience, settings, prompt);
    const hashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags.join(" ") : parsed.hashtags ?? "";
    return { title: parsed.title?.trim() || slugTitleFromBody(parsed.body), body: parsed.body.trim(), hashtags: normalizeHashtags(hashtags), prompt, generationMode: "anthropic" as const, generationDetail: `Generated by ${model}.` };
  } catch {
    return fallbackDraft(input.topic, input.audience, settings, prompt);
  }
}

// Normalizes a URL down to a comparable hostname: lowercased, with a leading
// "www." stripped on either side, so a DeployedApp's url (from Cloudflare)
// and a products row's url (hand-entered) can be joined even when one has
// "www." and the other doesn't.
function hostnameOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

// Lets /drafts/save and /drafts/generate attach a tracking link the same way
// /compose does, without the operator picking a product explicitly: a
// draft's sourceUrl is joined to a product by hostname, same as the
// DeployedApp<->Product join above.
function matchProductByUrl(products: Product[], rawUrl: string): Product | undefined {
  const host = hostnameOf(rawUrl);
  if (!host) return undefined;
  return products.find((p) => hostnameOf(p.url) === host);
}

// Resolves the draft's project by hostname on every save (not just the first
// one), so a draft already linked from before this matching existed - or
// saved before its product was registered - still gets productId backfilled
// the next time it's edited. Link creation stays one-shot (createLink:
// false once the draft already has one) - a draft must still save even if
// link creation fails (e.g. a malformed product url), so that part never
// throws, it just leaves the draft unlinked, same outcome as today.
async function attachTrackingLink(
  db: D1Database,
  sourceUrl: string,
  appUrl: string,
  options: { createLink: boolean }
): Promise<{ productId: string; linkId: string | null; linkUrl: string | null } | null> {
  if (!sourceUrl.trim()) return null;
  const products = await new TrafficRepository(db).listProducts();
  const product = matchProductByUrl(products, sourceUrl);
  if (!product) return null;
  if (!options.createLink) return { productId: product.id, linkId: null, linkUrl: null };
  try {
    const link = await new LinkRepository(db).createLink({
      productId: product.id,
      destinationUrl: product.url,
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: product.slug
    });
    return { productId: product.id, linkId: link.id, linkUrl: `${appUrl.replace(/\/$/, "")}/r/${link.code}` };
  } catch {
    return { productId: product.id, linkId: null, linkUrl: null };
  }
}

// Groups DeployedApps by the product (project) they belong to, joined the
// same way /traffic already does: by hostname, not by Cloudflare resource
// kind. A project can own more than one resource (e.g. a Pages frontend and
// a Worker API, or just one combined Worker) - the point of grouping by
// project instead of kind is that a single Worker is not reliably "the
// backend"; it might serve a frontend too. An app with no matching product
// is surfaced separately rather than guessed into a group.
function groupDeployedAppsByProject(apps: DeployedApp[], products: Product[]): { groups: DeployedAppsProjectGroup[]; ungrouped: DeployedApp[] } {
  const groupByProductId = new Map<string, DeployedAppsProjectGroup>();
  const ungrouped: DeployedApp[] = [];

  for (const app of apps) {
    const appHost = app.url ? hostnameOf(app.url) : null;
    // A project's API can legitimately live on a subdomain of its own site
    // (api.stock.ryanxu.dev under a product registered at stock.ryanxu.dev),
    // so an exact hostname match isn't the only case that counts - a
    // subdomain of the registered hostname does too. Confirmed against this
    // account's real setup (financeweb: finance-web-ui at stock.ryanxu.dev,
    // finance-api at api.stock.ryanxu.dev - same project, two resources).
    const matched = appHost
      ? products.find((p) => {
          const productHost = hostnameOf(p.url);
          return productHost !== null && (appHost === productHost || appHost.endsWith(`.${productHost}`));
        })
      : undefined;
    if (!matched) {
      ungrouped.push(app);
      continue;
    }
    const existing = groupByProductId.get(matched.id);
    if (existing) {
      existing.apps.push(app);
    } else {
      groupByProductId.set(matched.id, { product: { id: matched.id, name: matched.name, url: matched.url }, apps: [app] });
    }
  }

  return { groups: [...groupByProductId.values()], ungrouped };
}

// Groups the drafts waiting for approval by project, same join as
// groupDeployedAppsByProject but by the draft's own productId (no hostname
// matching needed, since a draft already records which product it's for).
// Within a group, oldest-waiting (createdAt ascending) surfaces first; groups
// themselves are ordered by urgency - whichever project's oldest draft has
// waited longest sorts first. Drafts with no product, or a product that no
// longer exists, fall into "unassigned" rather than being dropped.
function groupDraftsByProject(drafts: Draft[], products: Product[]): { groups: NeedsApprovalProjectGroup[]; unassigned: Draft[] } {
  const byCreatedAtAsc = (a: Draft, b: Draft) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
  const productById = new Map(products.map((p) => [p.id, p]));
  const draftsByProductId = new Map<string, Draft[]>();
  const unassigned: Draft[] = [];

  for (const draft of drafts) {
    const product = draft.productId ? productById.get(draft.productId) : undefined;
    if (!product) {
      unassigned.push(draft);
      continue;
    }
    const existing = draftsByProductId.get(product.id);
    if (existing) {
      existing.push(draft);
    } else {
      draftsByProductId.set(product.id, [draft]);
    }
  }

  const groups: NeedsApprovalProjectGroup[] = [...draftsByProductId.entries()].map(([productId, groupDrafts]) => ({
    product: { id: productId, name: productById.get(productId)!.name },
    drafts: [...groupDrafts].sort(byCreatedAtAsc)
  }));
  groups.sort((a, b) => Date.parse(a.drafts[0].createdAt) - Date.parse(b.drafts[0].createdAt));

  return { groups, unassigned: [...unassigned].sort(byCreatedAtAsc) };
}

function renderFlash(path: string, message: string): string {
  const url = new URL(path, "https://threads-autoposter.invalid");
  url.searchParams.set("flash", message);
  return `${url.pathname}${url.search}`;
}

export class ApprovalRequiredError extends Error {
  constructor(readonly draftId: string) {
    super("This draft has no approval. Approve it before publishing.");
    this.name = "ApprovalRequiredError";
  }
}

export class WorkerApp {
  private readonly drafts;
  private readonly schedules;
  private readonly settings;
  private readonly jobs;
  private readonly threads;
  private readonly engagementRepo;
  private readonly anthropic;
  private readonly resend;

  constructor(private readonly env: Env) {
    this.drafts = new D1DraftRepository(env.DB);
    this.schedules = new D1ScheduleRepository(env.DB);
    this.settings = new D1SettingsRepository(env.DB, env.DRY_RUN_MODE !== "false");
    this.jobs = new D1PublishJobRepository(env.DB);
    this.threads = new WorkerThreadsClient(env);
    this.engagementRepo = new D1EngagementRepository(env.DB);
    this.anthropic = new AnthropicEngagementClient(env);
    this.resend = new ResendClient(env);
  }

  private async enqueueJob(draft: Draft, mode: "manual" | "scheduled", scheduleId?: string | null, scheduledFor?: string | null): Promise<string> {
    // The single choke point every publish passes through. The DB trigger is
    // the backstop; this is the check that produces a usable message.
    const current = await this.drafts.getDraft(draft.id);
    if (!current?.approvedAt) throw new ApprovalRequiredError(draft.id);

    const segments = splitThreadSegments(draft.body, ""); // tag now rides on topic_tag, not the text
    const id = crypto.randomUUID();
    // Freeze hashtags and the promo clip at enqueue time, same as segments
    // above. Without this, editing the draft after it is queued (which
    // revokes approval, but the already-queued job keeps running) would
    // publish the approved body with different hashtags or a different clip
    // than what was actually approved.
    await this.jobs.createJob({
      id, draftId: draft.id, scheduleId, contentSnapshot: draft.body, segmentsJson: JSON.stringify(segments),
      hashtagsSnapshot: draft.hashtags, mediaUrlSnapshot: (await this.mediaUrlForDraft(draft)) ?? null,
      mode, scheduledFor
    });
    try {
      await this.drafts.consumeApproval(draft.id);
    } catch (error) {
      // The job row must not outlive the approval it was created against.
      // Ordering is forced: the DB trigger requires approval to still be set
      // when the row is inserted, so consumption can only happen after.
      // If it fails, undo the row rather than leave a job nothing will run.
      await this.jobs.deleteJob(id).catch((cleanupError) => {
        console.error("failed to remove orphaned publish job", id, cleanupError);
      });
      throw error;
    }
    try {
      await this.env.PUBLISH_QUEUE.send({ jobId: id });
    } catch (error) {
      // Approval is already consumed at this point, and it is deliberately
      // NOT restored here: leaving it consumed means the next cron tick
      // hits the ApprovalRequiredError -> blocked_publishes path below
      // instead of silently retrying a possibly-broken queue every minute.
      await this.jobs.deleteJob(id).catch((cleanupError) => {
        console.error("failed to remove orphaned publish job", id, cleanupError);
      });
      throw error;
    }
    return id;
  }

  async enqueueDueSchedules(nowIso: string): Promise<{ enqueued: number; blocked: string[] }> {
    const due = await this.schedules.getDueSchedules(nowIso);
    let enqueued = 0;
    const blocked: string[] = [];

    for (const schedule of due) {
      const draft = await this.drafts.getDraft(schedule.draftId);
      if (draft?.body.trim()) {
        try {
          await this.enqueueJob(draft, "scheduled", schedule.id, schedule.nextRunAt);
          enqueued += 1;
        } catch (error) {
          if (!(error instanceof ApprovalRequiredError)) {
            // Never let one schedule's failure abort the whole cron tick -
            // checkGeoSignals() and traffic-source polling run after this
            // loop in scheduled(), and an uncaught throw here would silently
            // stop them too. Log and move on to the next schedule.
            console.error("failed to enqueue schedule", schedule.id, error);
            continue;
          }
          // Leave the schedule untouched. markEnqueued would deactivate a
          // 'once' schedule or advance a recurring one, so marking a blocked
          // schedule would silently cancel a post the operator meant to send.
          // It stays due and publishes on the next tick after approval.
          blocked.push(draft.id);
          // The cron runs every minute, so a draft left unapproved would
          // otherwise get a fresh row every tick forever. Approving the
          // draft deletes every row for it (see the approve route below),
          // so "a row already exists" means "still unresolved" - skip the
          // insert rather than pile up duplicates for the same block.
          const existing = await this.env.DB
            .prepare("SELECT 1 FROM blocked_publishes WHERE draft_id = ? LIMIT 1")
            .bind(draft.id)
            .first();
          if (!existing) {
            await this.env.DB
              .prepare("INSERT INTO blocked_publishes (draft_id, schedule_id, blocked_at) VALUES (?, ?, ?)")
              .bind(draft.id, schedule.id, nowIso)
              .run();
          }
          continue;
        }
      }
      await this.schedules.markEnqueued(schedule, nowIso);
    }

    return { enqueued, blocked };
  }

  async processJob(jobId: string): Promise<void> {
    const job = await this.jobs.getJob(jobId);
    if (!job) return;
    const now = new Date();
    const claimed = await this.jobs.claimJob(job.id, now.toISOString(), new Date(now.getTime() - 10 * 60_000).toISOString());
    if (!claimed) return;
    const draft = await this.drafts.getDraft(job.draftId);
    if (!draft) {
      await this.jobs.markFailed(job.id, "Draft missing during publish", new Date().toISOString());
      return;
    }
    try {
      const settings = await this.settings.getSettings();
      const connection = await this.settings.getThreadsConnection();
      const schedule = job.scheduleId ? await this.schedules.getSchedule(job.scheduleId) : null;
      const segments = JSON.parse(job.segmentsJson) as string[];
      if (settings.dryRunMode || !connection?.accessToken) {
        await this.jobs.markCompleted(job.id, "simulated", { providerPostId: `sim-${job.id.slice(0, 8)}`, publishedUrl: "", errorMessage: settings.dryRunMode ? "Dry-run mode is enabled. No live post was sent." : "Threads account is not connected yet.", finishedAt: new Date().toISOString() });
      } else if (schedule && !schedule.autoPublish) {
        await this.jobs.markCompleted(job.id, "simulated", { providerPostId: `hold-${job.id.slice(0, 8)}`, publishedUrl: "", errorMessage: "Schedule fired, but auto-publish is disabled for this schedule.", finishedAt: new Date().toISOString() });
      } else {
        // Prefer what was frozen at enqueue time. A NULL snapshot means this
        // job predates migration 0010 (or the migration has not been applied
        // yet) - fall back to the live draft so old and in-flight rows keep
        // publishing exactly as they did before this snapshot existed.
        const mediaUrl = job.mediaUrlSnapshot ?? (await this.mediaUrlForDraft(draft));
        const hashtags = job.hashtagsSnapshot ?? draft.hashtags;
        const result = await this.threads.publishThread(connection.accessToken, segments, mediaUrl, hashtags);
        await this.jobs.markCompleted(job.id, "published", { providerPostId: result.postId, publishedUrl: result.permalink, errorMessage: "", finishedAt: new Date().toISOString() });
      }
    } catch (error) {
      await this.jobs.markFailed(job.id, error instanceof Error ? error.message : String(error), new Date().toISOString());
    }
  }


  /**
   * Resolve the promo clip for a campaign draft. Drafts are tagged
   * orbit-handoff:<app> (English) or orbit-handoff-yue:<app> (HK Cantonese); clips are
   * published at MEDIA_BASE_URL under matching names. Anything else falls back to the
   * draft's product asset_path (a still image), or publishes as text if neither is set.
   */
  private async mediaUrlForDraft(draft: { generationDetail?: string; productId?: string | null }): Promise<string | undefined> {
    const base = this.env.MEDIA_BASE_URL;
    const match = base ? /^orbit-handoff(-yue)?:(.+)$/.exec(draft.generationDetail ?? "") : null;
    if (match) {
      const [, isYue, app] = match;
      // glowup is a rendered promo card with no Cantonese variant.
      if (isYue && app === "glowup") return undefined;
      return isYue ? `${base}/yue/${app}.mp4` : `${base}/${app}.mp4`;
    }
    if (!draft.productId) return undefined;
    const row = await this.env.DB.prepare("SELECT asset_path FROM products WHERE id = ?").bind(draft.productId).first<{ asset_path: unknown }>();
    const assetPath = row?.asset_path ? String(row.asset_path) : "";
    return assetPath || undefined;
  }

  async queue(batch: MessageBatch<{ jobId: string }>): Promise<void> {
    for (const message of batch.messages) {
      await this.processJob(message.body.jobId);
      message.ack();
    }
  }

  /**
   * Keep the Threads connection alive without human involvement.
   * Long-lived tokens last 60 days and can be refreshed once they are 24h old, so
   * renewing inside the final stretch turns a 60-day credential into a standing one.
   * A token already past expiry cannot be refreshed — that needs a fresh authorization.
   */
  private async maintainThreadsToken(): Promise<void> {
    try {
      const connection = await this.settings.getThreadsConnection();
      if (!connection?.accessToken || !connection.tokenExpiresAt) return;
      const msLeft = Date.parse(connection.tokenExpiresAt) - Date.now();
      if (Number.isNaN(msLeft)) return;
      if (msLeft > RENEW_WINDOW_MS || msLeft <= 0) return;
      const renewed = await this.threads.refreshLongLivedToken(connection.accessToken);
      const expiresAt = renewed.expires_in > 0 ? new Date(Date.now() + renewed.expires_in * 1000).toISOString() : null;
      await this.settings.saveThreadsConnection({
        accountId: connection.accountId,
        accountName: connection.accountName,
        accessToken: renewed.access_token,
        tokenExpiresAt: expiresAt,
        scopes: connection.scopes,
        metadata: connection.metadataJson ? JSON.parse(connection.metadataJson) : {}
      });
    } catch {
      // Never let renewal failure block the cron. The next tick retries, and there is
      // a multi-day runway before the token actually lapses.
    }
  }

  /**
   * Routine (not autonomous) monitoring: once a day, snapshot quirky.gg's real
   * game x region play data as a signal to check before planning new posts.
   * Filters to pairs clearing the endpoint's own minPlays threshold — opens
   * with zero plays are crawler noise, not weak positive signal. Never reads
   * from this table to alter scheduling; it exists to be looked at, not acted
   * on automatically. `sampled` is stored per-row so a reader can tell whether
   * the endpoint considered its own top-N ordering trustworthy at that time.
   */
  private async checkGeoSignals(): Promise<void> {
    try {
      if (!this.env.STATS_KEY) return;
      const last = await this.env.DB.prepare(
        "SELECT checked_at FROM geo_signals ORDER BY checked_at DESC LIMIT 1"
      ).first<{ checked_at: string }>();
      if (last && Date.now() - Date.parse(last.checked_at) < 24 * 60 * 60 * 1000) return;

      const response = await fetch(
        `https://quirky.gg/api/geo-top?key=${encodeURIComponent(this.env.STATS_KEY)}&n=10`
      );
      if (!response.ok) return;
      // Cast rather than response.json<T>(): that generic is a Workers runtime
      // extension, and worker/tsconfig.json declares lib DOM, whose json() takes
      // no type argument. Casting keeps the type without adding workers-types.
      const data = (await response.json()) as {
        ok: boolean; sampled: boolean; minPlays: number; generated: string;
        pairs: Array<{ game: string; region: string; opens: number; plays: number; score: number }>;
      };
      if (!data.ok) return;

      const checkedAt = new Date().toISOString();
      const real = data.pairs.filter((pair) => pair.plays >= data.minPlays);
      for (const pair of real) {
        await this.env.DB.prepare(
          `INSERT INTO geo_signals (checked_at, source_generated_at, sampled, game, region, opens, plays, score)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(checkedAt, data.generated, data.sampled ? 1 : 0, pair.game, pair.region, pair.opens, pair.plays, pair.score).run();
      }
    } catch {
      // Best-effort. A missed day just means the next cron tick tries again.
    }
  }

  async scheduled(nowIso: string): Promise<void> {
    await this.maintainThreadsToken();
    const scheduleResult = await this.enqueueDueSchedules(nowIso);
    if (scheduleResult.blocked.length > 0) {
      console.warn("scheduled publish blocked, needs approval", scheduleResult.blocked);
    }
    await this.checkGeoSignals();
    await this.maybeRunDailyEngagement(nowIso);
    // Traffic polling is last and self-isolating. A poller fault must never
    // delay or skip the publish path above it.
    try {
      await pollAllTrafficSources({ repo: new TrafficRepository(this.env.DB), env: this.env });
    } catch (error) {
      console.error("traffic poll failed", error);
    }
  }

  /**
   * Cloudflare's Workers Free plan caps cron triggers at 5 per account, shared
   * across every Worker on the account, not just this one - that cap was
   * already hit, so engagement cannot get its own Cron Trigger. Folding the
   * daily check into the existing per-minute cron instead, gated by the same
   * rolling-24h pattern checkGeoSignals already uses, avoids needing a second
   * trigger at all.
   *
   * A real production run surfaced a race here: scheduledEngagement can take
   * longer than a minute (discovery + resolve + screen + send are all real
   * network calls), so a second per-minute tick could fire, read the same
   * stale engagementLastRunAt a first tick hadn't finished overwriting yet,
   * and also run - two overlapping sends against the 1-reply/day cap. The
   * SELECT-then-act check above used to leave exactly that gap open. Claiming
   * the slot with a single conditional UPSERT closes it: D1 serializes writes
   * to the same row, so of two overlapping claims only one can see the
   * pre-claim value and win, regardless of how long the loser would otherwise
   * have taken to notice.
   */
  async maybeRunDailyEngagement(nowIso: string): Promise<void> {
    try {
      const cutoffIso = new Date(Date.parse(nowIso) - 24 * 60 * 60 * 1000).toISOString();
      const claim = await this.env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('engagementLastRunAt', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
         WHERE app_settings.value <= ?`
      ).bind(nowIso, cutoffIso).run();
      if (!claim.meta?.changes) return; // gate still closed, or another tick already claimed this run
      await this.scheduledEngagement(nowIso);
    } catch (error) {
      console.error("daily engagement gate failed", error);
    }
  }

  async scheduledEngagement(nowIso: string): Promise<void> {
    try {
      const result = await runDailyEngagement({
        settings: this.settings, repo: this.engagementRepo, anthropic: this.anthropic, resend: this.resend,
        products: new TrafficRepository(this.env.DB), nowIso
      });
      // Operational visibility only - these two keys are deliberately not part of
      // the typed AppSettings interface. Same app_settings key/value table and
      // upsert shape D1SettingsRepository.saveSettings already uses.
      const reason = result.sent ? "sent" : (result.reason ?? "unknown");
      await this.engagementRepo.recordRun({ ranAt: nowIso, outcome: reason, surfacedPosts: result.surfaced ?? [] });
      await this.env.DB.prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
      ).bind("engagementLastRunAt", nowIso).run();
      await this.env.DB.prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
      ).bind("engagementLastRunReason", reason).run();
    } catch (error) {
      // Same discipline as every other scheduled() step: a fault here must
      // never take down the rest of the cron dispatch.
      console.error("daily engagement run failed", error);
    }
  }

  /**
   * Authentication boundary. Everything except the paths in
   * `isPublicPath` requires an admin session; see admin-gate.ts for why the
   * gate lives in the app rather than in Cloudflare Access.
   *
   * It wraps `handleRequest` instead of being checked inside it because that
   * method has dozens of return paths, and a gate that has to be remembered
   * at each one is a gate that will eventually be forgotten at one.
   */
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (isPublicPath(path)) return this.handleRequest(request);

    const gate = await checkAdmin(request, this.env);
    if (!gate.ok) return gate.response as Response;

    const response = await this.handleRequest(request);
    if (!gate.setCookie) return response;
    // A fresh login: hand the browser the cookie so the key stops travelling
    // in the query string.
    const withCookie = new Response(response.body, response);
    withCookie.headers.append("Set-Cookie", gate.setCookie);
    return withCookie;
  }

  private async handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith("/static/")) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = path.slice("/static".length) || "/";
      return this.env.ASSETS.fetch(new Request(assetUrl, request));
    }
    if (path === "/healthz") return Response.json({ ok: true, app: this.env.APP_NAME, now: new Date().toISOString() });

    // Short-link redirect. Placed before every authenticated route because it is
    // public by design: the code is the only credential a reader ever has.
    const shortCode = path.match(/^\/r\/(mkt_[a-z0-9]+)$/);
    if (request.method === "GET" && shortCode) {
      return handleShortLinkRedirect(shortCode[1], request, new LinkRepository(this.env.DB));
    }

    if (path === "/api/schedule-feed") {
      // Read-only feed for quirky.gg/stats. Gated by STATS_KEY so post text and the
      // posting plan are not exposed to anyone who finds the URL. Locked by default —
      // if the secret is unset, every request is refused rather than silently open.
      const key = this.env.STATS_KEY;
      if (!key || url.searchParams.get("key") !== key) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }

      const pacific = (iso: string) =>
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Vancouver", weekday: "short", month: "short", day: "numeric",
          hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short"
        }).format(new Date(iso));

      const firstLine = (body: string) => body.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
      const statusOf = (jobStatus: string | null, isActive: number) => {
        if (jobStatus === "published") return "posted";
        if (jobStatus === "simulated") return "held";
        if (jobStatus === "failed") return "failed";
        if (jobStatus === "queued" || jobStatus === "publishing") return "processing";
        return isActive ? "pending" : "paused";
      };

      const scheduled = await this.env.DB.prepare(
        `SELECT s.id AS sid, s.label, s.next_run_at AS at, s.is_active AS active,
                d.title, d.body,
                (SELECT pj.status FROM publish_jobs pj WHERE pj.schedule_id = s.id
                   ORDER BY pj.created_at DESC LIMIT 1) AS job_status,
                (SELECT pj.published_url FROM publish_jobs pj WHERE pj.schedule_id = s.id
                   ORDER BY pj.created_at DESC LIMIT 1) AS published_url,
                (SELECT pj.provider_post_id FROM publish_jobs pj WHERE pj.schedule_id = s.id
                   ORDER BY pj.created_at DESC LIMIT 1) AS provider_post_id
         FROM schedules s JOIN drafts d ON d.id = s.draft_id
         WHERE d.generation_detail LIKE 'orbit-handoff%'`
      ).all<{ sid: string; label: string; at: string; active: number; title: string; body: string; job_status: string | null; published_url: string | null; provider_post_id: string | null }>();

      const manual = await this.env.DB.prepare(
        `SELECT pj.id AS sid, d.title AS label, pj.finished_at AS at, 0 AS active,
                d.title, d.body, pj.status AS job_status, pj.published_url, pj.provider_post_id
         FROM publish_jobs pj JOIN drafts d ON d.id = pj.draft_id
         WHERE pj.schedule_id IS NULL AND pj.status = 'published'
           AND d.generation_detail LIKE 'orbit-handoff%'`
      ).all<{ sid: string; label: string; at: string; active: number; title: string; body: string; job_status: string | null; published_url: string | null; provider_post_id: string | null }>();

      const rawItems = [...scheduled.results, ...manual.results]
        .filter((r) => r.at)
        .map((r) => ({
          at: r.at,
          atPacific: pacific(r.at),
          title: r.title,
          excerpt: firstLine(r.body),
          status: statusOf(r.job_status, r.active),
          publishedUrl: r.published_url || undefined,
          providerPostId: r.provider_post_id || undefined
        }))
        .sort((a, b) => a.at.localeCompare(b.at));

      // A post shown as "posted" may since have been deleted by hand in the Threads app —
      // this system has no other way to learn that. Check live rather than trust the
      // stored status; Meta returns THApiException code 100 / subcode 33 for a gone post.
      // Checked per request rather than cached: at current volume (~1 post/day) this is a
      // handful of calls, not a rate-limit concern.
      const connection = await this.settings.getThreadsConnection();
      const items = await Promise.all(
        rawItems.map(async (item) => {
          if (item.status !== "posted" || !item.providerPostId || !connection?.accessToken) return item;
          try {
            const check = await fetch(
              `${this.env.THREADS_API_BASE_URL}/${item.providerPostId}?fields=id&access_token=${connection.accessToken}`
            );
            if (!check.ok) {
              const body = (await check.json()) as { error?: { code?: number; error_subcode?: number } };
              if (body.error?.code === 100 && body.error?.error_subcode === 33) {
                // Drop the link along with the status — a "removed" post's URL now
                // resolves to nothing on Threads, so keeping it would hand the reader
                // a dead link disguised as a working one.
                return { ...item, status: "removed", publishedUrl: undefined };
              }
            }
          } catch {
            // Network hiccup during the check — leave the stored status as-is rather
            // than falsely mark a live post removed.
          }
          return item;
        })
      );

      return Response.json({ ok: true, items });
    }

    if (path === "/api/geo-signals") {
      // Read-only view of the daily geo-signal snapshots checkGeoSignals() writes.
      // Same gate as schedule-feed. This is the only consumer-facing surface for
      // that data — nothing in this app reads it back to alter scheduling.
      const key = this.env.STATS_KEY;
      if (!key || url.searchParams.get("key") !== key) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const rows = await this.env.DB.prepare(
        "SELECT checked_at, sampled, game, region, opens, plays, score FROM geo_signals ORDER BY checked_at DESC, score DESC LIMIT 200"
      ).all();
      return Response.json({ ok: true, rows: rows.results });
    }


    const drafts = this.drafts;
    const schedules = this.schedules;
    const settings = this.settings;
    const jobs = this.jobs;
    const appName = this.env.APP_NAME;

    if (request.method === "GET" && path === "/") {
      const traffic = new TrafficRepository(this.env.DB);
      const linkRepo = new LinkRepository(this.env.DB);
      const since = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);

      // The worklist needs its own data (all drafts, all schedules, recent jobs,
      // settings, the draft-to-link-code map) alongside the traffic summary's data.
      // None of these round trips depend on each other, so fan them out with
      // Promise.all rather than awaiting one at a time.
      const [products, sources, clicks, allDrafts, allSchedules, recentJobs, currentSettings, threadsConnection, linkRows] = await Promise.all([
        traffic.listProducts(),
        traffic.listActiveSources(),
        linkRepo.clicksByCode(since),
        drafts.listDrafts(),
        schedules.listSchedules(),
        jobs.listRecentJobs(6),
        settings.getSettings(),
        settings.getThreadsConnection(),
        this.env.DB.prepare(
          "SELECT d.id AS draft_id, l.code AS code FROM drafts d JOIN links l ON l.id = d.link_id"
        ).all<{ draft_id: string; code: string }>()
      ]);

      let pageviews7d: number | null = null;
      for (const product of products) {
        for (const point of await traffic.listDaily(product.id, since)) {
          if (point.metric === "pageviews") pageviews7d = (pageviews7d ?? 0) + point.value;
        }
      }

      const freshest = sources
        .map((source) => (source.lastPolledAt ? Date.now() - Date.parse(source.lastPolledAt) : null))
        .filter((ms): ms is number => ms !== null)
        .sort((a, b) => a - b)[0];

      // A draft's approval is single-use and gets cleared the moment its
      // schedule fires, so every post that already went out correctly
      // re-appears as "unapproved" forever after - a draft only ever reaches
      // a 'published'/'simulated' job if it already had its one shot.
      // Excluding those (rather than requiring a still-active schedule)
      // keeps genuinely pending drafts visible: ones with no schedule yet
      // (fresh drafts, migration-seeded ones) and blocked ones, since
      // enqueueDueSchedules() throws ApprovalRequiredError before a job row
      // is ever created.
      const settledDraftIds = new Set(
        (
          await this.env.DB
            .prepare("SELECT DISTINCT draft_id FROM publish_jobs WHERE status IN ('published', 'simulated')")
            .all<{ draft_id: string }>()
        ).results.map((r) => String(r.draft_id))
      );
      const needsApproval = allDrafts.filter((d) => !d.approvedAt && d.body.trim() && !settledDraftIds.has(d.id));
      const scheduledDraftIds = new Set(allSchedules.filter((s) => s.isActive).map((s) => s.draftId));
      const approvedAwaitingSchedule = allDrafts.filter((d) => d.approvedAt && !scheduledDraftIds.has(d.id));
      const latestFailedRows = await this.env.DB
        .prepare(`
          SELECT pj.draft_id AS draft_id, pj.error_message AS error_message
          FROM publish_jobs pj
          WHERE pj.status = 'failed'
            AND pj.created_at = (SELECT MAX(pj2.created_at) FROM publish_jobs pj2 WHERE pj2.draft_id = pj.draft_id)
        `)
        .all<{ draft_id: string; error_message: string }>();
      const failedJobsByDraft = new Map(latestFailedRows.results.map((r) => [String(r.draft_id), String(r.error_message)]));
      const { groups: needsApprovalGroups, unassigned: needsApprovalUnassigned } = groupDraftsByProject(needsApproval, products);
      const blockedRows = await this.env.DB
        .prepare("SELECT DISTINCT draft_id FROM blocked_publishes ORDER BY blocked_at DESC LIMIT 50")
        .all<{ draft_id: string }>();
      const blockedDraftIds = blockedRows.results.map((r) => String(r.draft_id));
      const codeByDraft = new Map(linkRows.results.map((r) => [String(r.draft_id), String(r.code)]));
      const recent = recentJobs.map((job) => {
        const code = codeByDraft.get(job.draftId);
        return { job, clicks: code ? (clicks[code] ?? 0) : null };
      });

      return html(renderDashboardPage({
        appName,
        drafts: allDrafts,
        schedules: allSchedules,
        jobs: recentJobs,
        dryRunMode: currentSettings.dryRunMode,
        isConnected: Boolean(threadsConnection?.accessToken),
        accountHandle: threadsConnection?.accountName || null,
        defaultTimeZone: this.env.DEFAULT_TIME_ZONE,
        needsApprovalGroups,
        needsApprovalUnassigned,
        blockedDraftIds,
        approvedAwaitingSchedule,
        failedJobsByDraft,
        upcoming: allSchedules.filter((s) => s.isActive).slice(0, 5),
        recent,
        traffic: {
          products: products.length,
          pageviews7d,
          clicks7d: Object.values(clicks).reduce((sum, n) => sum + n, 0),
          stalestSourceHours: freshest === undefined ? null : Math.floor(freshest / 3600000),
          failingSources: sources.filter((source) => source.lastError).length
        }
      }));
    }
    if (request.method === "GET" && path === "/compose") {
      return html(renderComposePage({
        appName,
        products: await new TrafficRepository(this.env.DB).listProducts(),
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }

    if (request.method === "POST" && path === "/compose") {
      const input = await form(request);
      const body = String(input.get("body") ?? "").trim();
      if (!body) return redirect("/compose?flash=Body%20cannot%20be%20empty.");

      const traffic = new TrafficRepository(this.env.DB);
      const product = (await traffic.listProducts()).find((p) => p.id === String(input.get("productId") ?? ""));
      if (!product) return redirect("/compose?flash=Pick%20a%20product%20from%20the%20list.");

      let linkId: string | null = null;
      let finalBody = body;

      if (input.get("createLink")) {
        try {
          const link = await new LinkRepository(this.env.DB).createLink({
            productId: product.id,
            destinationUrl: product.url,
            utmSource: "threads",
            utmMedium: "social",
            utmCampaign: product.slug
          });
          linkId = link.id;
          finalBody = `${body}\n\n${this.env.APP_URL.replace(/\/$/, "")}/r/${link.code}`;
        } catch (error) {
          return redirect(`/compose?flash=${encodeURIComponent(`Could not create the link: ${String((error as Error)?.message ?? error)}`)}`);
        }
      }

      const draft = await drafts.saveDraft({
        body: finalBody,
        sourceUrl: product.url,
        productId: product.id,
        linkId,
        locale: String(input.get("locale") ?? "en")
      });

      return redirect(`/drafts?draftId=${draft.id}&flash=${encodeURIComponent("Draft saved. Approve it on the home page before it can publish.")}`);
    }

    if (request.method === "GET" && path === "/traffic") {
      const days = 30;
      const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

      // Traffic lists apps straight from Cloudflare (Task 4's listDeployedApps),
      // not the manually-maintained products table. A DeployedApp has no product_id
      // of its own, so each one is joined below to a products row by hostname to
      // recover its real series/sources.
      let apps: DeployedApp[] = [];
      let loadError: string | undefined;
      if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) {
        loadError = "Cloudflare is not configured (CF_API_TOKEN/CF_ACCOUNT_ID missing).";
      } else {
        try {
          apps = await listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN });
        } catch (error) {
          loadError = error instanceof Error ? error.message : String(error);
        }
      }

      const traffic = new TrafficRepository(this.env.DB);
      const [allSources, allProducts] = await Promise.all([traffic.listActiveSources(), traffic.listProducts()]);

      // Each deployed app is joined to a products row by hostname (ignoring a
      // leading "www." on either side), the only thing a DeployedApp and a
      // Product share. A match gets its real series/sources looked up by the
      // matched product's id, the same way the pre-Deployed-Apps code looked
      // them up directly; no match keeps the existing empty series/sources,
      // which the view already shows as "No metrics recorded" / "No data".
      const products = await Promise.all(
        apps.map(async (app) => {
          // Every Worker-type DeployedApp has url: null (hardcoded in listDeployedApps),
          // so this is the common case, not an edge case. "—" matches the convention
          // deployed-apps.ts already uses for the same null-url case, instead of an
          // empty href="#" anchor with no visible link text.
          const product = { name: app.name, url: app.url ?? "—" };
          const appHost = app.url ? hostnameOf(app.url) : null;
          const matched = appHost ? allProducts.find((p) => hostnameOf(p.url) === appHost) : undefined;
          if (!matched) return { product, series: {}, sources: [] };

          const metrics = [...new Set((await traffic.listDaily(matched.id, since)).map((p) => p.metric))];
          const series: Record<string, Array<{ date: string; value: number | null }>> = {};
          await Promise.all(
            metrics.map(async (metric) => {
              series[metric] = await traffic.seriesFor(matched.id, metric, since);
            })
          );
          return { product, series, sources: allSources.filter((s) => s.productId === matched.id) };
        })
      );

      // Apps with real traffic data are what the operator actually came to look
      // at; apps still showing "No metrics recorded" sink to the bottom instead
      // of pushing live numbers below the fold. Array#sort is stable, so ties
      // keep the apps' existing (most-recently-deployed) order.
      const hasTraffic = (entry: (typeof products)[number]) =>
        Object.values(entry.series).some((points) => points.some((p) => p.value !== null));
      products.sort((a, b) => Number(hasTraffic(b)) - Number(hasTraffic(a)));

      return html(renderTrafficPage({ appName, products, days, loadError, defaultTimeZone: this.env.DEFAULT_TIME_ZONE, flash: url.searchParams.get("flash") ?? undefined }));
    }

    if (request.method === "GET" && path === "/products") {
      return html(renderProductsPage({
        appName,
        products: await new TrafficRepository(this.env.DB).listProducts(),
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }

    if (request.method === "POST" && path === "/products") {
      const input = await form(request);
      const slug = (input.get("slug") ?? "").trim();
      if (!/^[a-z0-9-]+$/.test(slug)) {
        return redirect(`/products?flash=${encodeURIComponent("Slug must be lowercase letters, digits, or hyphens.")}`);
      }

      // <input type="url"> is client-side only and trivially bypassed. Validate
      // the same way LinkRepository.createLink does, so a bad url is caught
      // here rather than becoming a live link later.
      const rawUrl = (input.get("url") ?? "").trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        return redirect(`/products?flash=${encodeURIComponent(`url is not a valid URL: ${rawUrl}`)}`);
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return redirect(`/products?flash=${encodeURIComponent(`url must be http or https, got ${parsedUrl.protocol}`)}`);
      }

      const now = new Date().toISOString();
      try {
        await this.env.DB.prepare(
          `INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, '', ?, '', ?, ?)`
        ).bind(
          crypto.randomUUID(), slug, input.get("name") || slug, rawUrl,
          input.get("positioning") ?? "", input.get("locales") ?? "", now, now
        ).run();
      } catch (error) {
        const message = String((error as Error)?.message ?? error);
        const friendly = /UNIQUE constraint failed/i.test(message)
          ? `Slug "${slug}" is already in use.`
          : `Could not add product: ${message}`;
        return redirect(`/products?flash=${encodeURIComponent(friendly)}`);
      }
      return redirect("/products?flash=Product%20added.");
    }

    if (request.method === "GET" && path === "/deployed-apps") {
      if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) {
        return html(renderDeployedAppsPage({ appName, groups: [], ungrouped: [], loadError: "Cloudflare is not configured (CF_API_TOKEN/CF_ACCOUNT_ID missing).", defaultTimeZone: this.env.DEFAULT_TIME_ZONE }));
      }
      try {
        const apps = await listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN });
        const products = await new TrafficRepository(this.env.DB).listProducts();
        const { groups, ungrouped } = groupDeployedAppsByProject(apps, products);
        return html(renderDeployedAppsPage({ appName, groups, ungrouped, flash: url.searchParams.get("flash") ?? undefined, defaultTimeZone: this.env.DEFAULT_TIME_ZONE }));
      } catch (error) {
        return html(renderDeployedAppsPage({ appName, groups: [], ungrouped: [], loadError: error instanceof Error ? error.message : String(error), defaultTimeZone: this.env.DEFAULT_TIME_ZONE }));
      }
    }
    const deployedAppDetail = path.match(/^\/deployed-apps\/([^/]+)$/);
    if (request.method === "GET" && deployedAppDetail) {
      if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) return new Response("Not found", { status: 404 });
      const apps = await listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN }).catch(() => []);
      const app = apps.find((a) => a.id === decodeURIComponent(deployedAppDetail[1]));
      if (!app) return new Response("Not found", { status: 404 });
      return html(renderDeployedAppDetailPage({ appName, app, defaultTimeZone: this.env.DEFAULT_TIME_ZONE }));
    }

    if (request.method === "GET" && path === "/links") {
      const linkRepo = new LinkRepository(this.env.DB);
      return html(renderLinksPage({
        appName,
        links: await linkRepo.listLinks(),
        products: await new TrafficRepository(this.env.DB).listProducts(),
        appUrl: this.env.APP_URL,
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }

    if (request.method === "POST" && path === "/links") {
      const input = await form(request);
      // createLink already validates destinationUrl and throws. Catch here
      // rather than letting a bad value become an unhandled 500.
      try {
        const link = await new LinkRepository(this.env.DB).createLink({
          productId: input.get("productId") ?? "",
          destinationUrl: input.get("destinationUrl") ?? "",
          contentRef: input.get("contentRef") ?? "",
          utmSource: input.get("utmSource") ?? "",
          utmMedium: input.get("utmMedium") ?? "",
          utmCampaign: input.get("utmCampaign") ?? ""
        });
        return redirect(`/links?flash=${encodeURIComponent(`Created ${link.code}`)}`);
      } catch (error) {
        return redirect(`/links?flash=${encodeURIComponent(error instanceof Error ? error.message : String(error))}`);
      }
    }

    if (request.method === "GET" && path === "/drafts") {
      const current = await settings.getSettings();
      const selected = url.searchParams.get("draftId");
      return html(renderDraftsPage({ appName, drafts: await drafts.listDrafts(), selectedDraft: selected ? await drafts.getDraft(selected) : null, settings: current, flash: url.searchParams.get("flash") ?? undefined }));
    }
    if (request.method === "GET" && path === "/scheduled") return html(renderScheduledHistoryPage({ appName, drafts: await drafts.listDrafts(), schedules: await schedules.listSchedules(), jobs: await jobs.listRecentJobs(50), defaultTimeZone: this.env.DEFAULT_TIME_ZONE, flash: url.searchParams.get("flash") ?? undefined }));
    if (request.method === "GET" && path === "/settings") {
      const connection = await settings.getThreadsConnection();
      return html(renderSettingsPage({ appName, settings: await settings.getSettings(), connectionLabel: connection?.accountName || connection?.accountId || "Not connected", hasThreadsEnv: Boolean(this.env.THREADS_APP_ID && this.env.THREADS_APP_SECRET && this.env.THREADS_REDIRECT_URI), hasAnthropicEnv: Boolean(this.env.ANTHROPIC_API_KEY), flash: url.searchParams.get("flash") ?? undefined }));
    }

    if (request.method === "GET" && path === "/engagement") {
      const current = await settings.getSettings();
      return html(renderEngagementPage({
        appName,
        candidates: await this.engagementRepo.listRecent(30),
        runs: await this.engagementRepo.listRecentRuns(30),
        engagementEnabled: current.engagementEnabled,
        hasAnthropicEnv: Boolean(this.env.ANTHROPIC_API_KEY),
        hasResendEnv: this.resend.configured,
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }
    if (request.method === "POST" && path === "/engagement/submit") {
      const input = await form(request);
      const postUrl = (input.get("postUrl") ?? "").trim();
      if (!/^https:\/\/www\.threads\.(com|net)\//.test(postUrl)) {
        return redirect(`/engagement?flash=${encodeURIComponent("That doesn't look like a threads.com/threads.net post URL.")}`);
      }
      const created = await this.engagementRepo.createCandidateIfNew({ source: "manual", postUrl, discoveredAt: new Date().toISOString() });
      return redirect(`/engagement?flash=${encodeURIComponent(created ? "Added. It takes priority over search results tomorrow." : "Already tracked.")}`);
    }
    if (request.method === "POST" && path === "/engagement/toggle") {
      const input = await form(request);
      const current = await settings.getSettings();
      await settings.saveSettings({ ...current, engagementEnabled: input.has("engagementEnabled") });
      return redirect("/engagement?flash=Saved.");
    }

    if (request.method === "POST" && path === "/drafts/save") {
      const input = await form(request);
      const id = input.get("id") || undefined;
      const existing = id ? await drafts.getDraft(id) : null;
      const sourceUrl = input.get("sourceUrl") ?? "";
      let body = input.get("body") ?? "";
      let linkId: string | null | undefined;
      // Only attach a link the first time this draft gets a sourceUrl match;
      // an already-linked draft keeps its link on every later edit/save. The
      // project match itself still runs every save, so an already-linked
      // draft whose productId never got backfilled (or wasn't resolvable
      // yet) picks it up on the next edit.
      const attached = await attachTrackingLink(this.env.DB, sourceUrl, this.env.APP_URL, { createLink: !existing?.linkId });
      if (attached?.linkUrl) {
        linkId = attached.linkId;
        body = `${body}\n\n${attached.linkUrl}`;
      }
      const draft = await drafts.saveDraft({ id, title: input.get("title") ?? "", prompt: input.get("prompt") ?? "", body, hashtags: input.get("hashtags") ?? "", sourceUrl, audience: input.get("audience") ?? "", tone: input.get("tone") ?? "", notes: input.get("notes") ?? "", status: body.trim() ? "ready" : "draft", productId: attached?.productId ?? null, linkId });
      return redirect(`/drafts?draftId=${encodeURIComponent(draft.id)}&flash=Draft%20saved.`);
    }
    if (request.method === "POST" && path === "/drafts/generate") {
      const input = await form(request);
      const jsonInput = input.get("inputJson")?.trim();
      const parsed = jsonInput
        ? JSON.parse(jsonInput) as { topic?: string; sourceUrl?: string; audience?: string; tone?: string; notes?: string; hashtags?: string }
        : { topic: input.get("topic") ?? "", sourceUrl: input.get("sourceUrl") ?? "", audience: input.get("audience") ?? "", tone: input.get("tone") ?? "", notes: input.get("notes") ?? "", hashtags: input.get("hashtags") ?? "" };
      const result = await generateDraft({ topic: parsed.topic ?? "", sourceUrl: parsed.sourceUrl ?? "", audience: parsed.audience ?? "", tone: parsed.tone ?? "", notes: parsed.notes ?? "" }, await settings.getSettings(), this.env);
      const sourceUrl = parsed.sourceUrl ?? "";
      const attached = await attachTrackingLink(this.env.DB, sourceUrl, this.env.APP_URL, { createLink: true });
      const body = attached?.linkUrl ? `${result.body}\n\n${attached.linkUrl}` : result.body;
      // A caller that already knows the exact topic tag it wants (e.g. the promo
      // skill, which verifies real Threads Community names via web search - a
      // generation call has no way to do that itself) can pass hashtags to
      // override whatever the model picked.
      const hashtags = parsed.hashtags?.trim() ? normalizeHashtags(parsed.hashtags) : result.hashtags;
      const draft = await drafts.saveDraft({ title: result.title, prompt: result.prompt, body, hashtags, sourceUrl, audience: parsed.audience ?? "", tone: parsed.tone ?? "", notes: parsed.notes ?? "", status: "ready", generationMode: result.generationMode, generationDetail: result.generationDetail, productId: attached?.productId ?? null, linkId: attached?.linkId ?? null });
      if (request.headers.get("accept")?.includes("application/json")) {
        return Response.json({ draftId: draft.id, reviewUrl: `${this.env.APP_URL.replace(/\/$/, "")}/drafts?draftId=${encodeURIComponent(draft.id)}`, title: draft.title, body: draft.body, hashtags: draft.hashtags, generationMode: draft.generationMode });
      }
      return redirect(`/drafts?draftId=${encodeURIComponent(draft.id)}&flash=Draft%20generated.`);
    }
    const draftDelete = path.match(/^\/drafts\/([^/]+)\/delete$/);
    if (request.method === "POST" && draftDelete) { await drafts.deleteDraft(draftDelete[1]); return redirect("/drafts?flash=Draft%20deleted."); }
    const approveDraft = path.match(/^\/drafts\/([^/]+)\/approve$/);
    if (request.method === "POST" && approveDraft) {
      const draft = await drafts.getDraft(approveDraft[1]);
      if (!draft || !draft.body.trim()) return redirect("/?flash=Cannot%20approve%20an%20empty%20draft.");
      if (!draft.hashtags.trim()) return redirect("/?flash=Add%20a%20topic%20tag%20before%20approving.");
      await drafts.approveDraft(draft.id, "operator");
      await this.env.DB.prepare("DELETE FROM blocked_publishes WHERE draft_id = ?").bind(draft.id).run();
      return redirect("/?flash=Approved.%20It%20can%20publish%20once.");
    }
    const publishNow = path.match(/^\/drafts\/([^/]+)\/publish-now$/);
    if (request.method === "POST" && publishNow) {
      const draft = await drafts.getDraft(publishNow[1]);
      if (!draft || !draft.body.trim()) return redirect(renderFlash(`/drafts?draftId=${publishNow[1]}`, "Draft body is empty."));
      try {
        await this.enqueueJob(draft, "manual");
      } catch (error) {
        if (error instanceof ApprovalRequiredError) {
          return redirect(`/drafts?draftId=${draft.id}&flash=${encodeURIComponent("Approval required before publishing.")}`);
        }
        throw error;
      }
      return redirect("/scheduled?flash=Publish%20job%20queued.");
    }
    if (request.method === "POST" && path === "/schedules") {
      const input = await form(request);
      await schedules.createSchedule({ draftId: input.get("draftId") ?? "", label: input.get("label") ?? "", scheduleType: (input.get("scheduleType") ?? "once") as Schedule["scheduleType"], runAt: input.get("runAt") ? new Date(input.get("runAt") as string).toISOString() : null, weekdays: input.get("weekdays") ?? "", timeOfDay: input.get("timeOfDay") ?? "", timeZone: input.get("timeZone") || this.env.DEFAULT_TIME_ZONE, autoPublish: input.has("autoPublish") });
      return redirect("/scheduled?flash=Schedule%20created.");
    }
    const scheduleDelete = path.match(/^\/schedules\/([^/]+)\/delete$/);
    if (request.method === "POST" && scheduleDelete) { await schedules.deleteSchedule(scheduleDelete[1]); return redirect("/scheduled?flash=Schedule%20deleted."); }
    if (request.method === "POST" && path === "/settings") {
      // The main settings form has no engagementEnabled checkbox (that lives on
      // /engagement). Read the current value and keep it, so saving this form
      // never silently flips engagement on/off as a side effect.
      const current = await settings.getSettings();
      await settings.saveSettings({ ...appSettingsFromForm(await form(request)), engagementEnabled: current.engagementEnabled });
      return redirect("/settings?flash=Settings%20saved.");
    }

    if (request.method === "GET" && path === "/auth/threads/start") {
      try {
        const state = crypto.randomUUID();
        const response = redirect(this.threads.buildAuthUrl(state));
        response.headers.set("set-cookie", `${cookieName}=${encodeURIComponent(state)}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax${this.env.APP_URL.startsWith("https://") ? "; Secure" : ""}`);
        return response;
      } catch (error) {
        return redirect(`/settings?flash=${encodeURIComponent(`Cannot start Threads auth: ${error instanceof Error ? error.message : String(error)}`)}`);
      }
    }
    if (request.method === "GET" && path === "/auth/threads/callback") {
      const code = url.searchParams.get("code") ?? "";
      const state = url.searchParams.get("state") ?? "";
      try {
        if (!code) throw new Error("Missing code");
        if (!state || state !== getCookie(request, cookieName)) throw new Error("Invalid OAuth state");
        const shortLived = await this.threads.exchangeCode(code);
        // Short-lived tokens die after an hour. Trade up immediately so the connection survives.
        const longLived = await this.threads.exchangeForLongLivedToken(shortLived.access_token);
        const expiresAt = longLived.expires_in > 0 ? new Date(Date.now() + longLived.expires_in * 1000).toISOString() : null;
        const profile = await this.threads.getProfile(longLived.access_token);
        await settings.saveThreadsConnection({ accountId: profile.id, accountName: profile.username || profile.name || profile.id, accessToken: longLived.access_token, tokenExpiresAt: expiresAt, scopes: this.env.THREADS_SCOPES, metadata: profile });
        const response = redirect("/settings?flash=Threads%20account%20connected.");
        response.headers.set("set-cookie", `${cookieName}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`);
        return response;
      } catch (error) {
        return redirect(`/settings?flash=${encodeURIComponent(`Threads auth failed: ${error instanceof Error ? error.message : String(error)}`)}`);
      }
    }
    if ((path === "/auth/threads/uninstall" || path === "/auth/threads/delete") && (request.method === "GET" || request.method === "POST")) { await settings.clearThreadsConnection(); return Response.json({ ok: true, message: `Threads ${path.endsWith("uninstall") ? "uninstall" : "delete"} callback received.` }); }
    return new Response("Not found", { status: 404 });
  }
}
