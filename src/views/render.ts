import { splitThreadSegments } from "../lib/text.js";
import { relativeTimeLabel } from "../lib/time.js";
import type { AppSettings, Draft, PublishJob, ScheduleWithDraft } from "../types/domain.js";

const DEFAULT_APP_NAME = "Flywheel";

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

// A short relative label ("3h ago") as the visible text, with the full
// local datetime in a hover title - shared by every view that shows a
// timestamp, so the full-on-hover behavior stays consistent everywhere.
// A native `title` attribute never shows on a touch device - there is no
// hover state to trigger it on iOS/Android, so the full datetime was
// invisible there no matter how long you pressed. This renders a small
// custom tooltip instead, shown on hover (desktop) and toggled by tapping
// (app.js), with `tabindex` so it's keyboard-reachable too.
export function timeCell(value: string | null, timeZone: string): string {
  const { short, full } = relativeTimeLabel(value, timeZone);
  return `<span class="time-label" tabindex="0">${escapeHtml(short)}<span class="time-tooltip">${escapeHtml(full)}</span></span>`;
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// escapeHtml makes a string safe as TEXT. A URL in an href needs more: a
// javascript: or data: URI contains none of the characters escapeHtml
// replaces, so it would render as a live link.
export function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return escapeHtml(parsed.toString());
    }
  } catch {
    // fall through
  }
  return "#";
}

// Matches a bare domain-like token (playorbit.pages.dev/apps/cosmic) or a
// full http(s) URL, requiring an alphabetic TLD-like final segment so plain
// decimals/initials (3.5, e.g., U.S.) never match. Threads itself auto-links
// bare domains in a published post's body - the "real post preview" this
// renders needs to show the same thing, not plain escaped text.
const URL_LIKE = /((?:https?:\/\/)?[a-zA-Z0-9][\w-]*(?:\.[a-zA-Z0-9][\w-]*)*\.[a-zA-Z]{2,}(?:\/[^\s]*)?)/g;

export function linkifyBody(body: string): string {
  return body
    .split(URL_LIKE)
    .map((part, index) => {
      // split() with one capturing group interleaves [text, match, text, match, ...];
      // odd indices are the URL-like matches.
      if (index % 2 === 0) return escapeHtml(part);
      const href = /^https?:\/\//.test(part) ? part : `https://${part}`;
      return `<a href="${safeHref(href)}" target="_blank" rel="noreferrer">${escapeHtml(part)}</a>`;
    })
    .join("");
}

export function statusPill(status: string): string {
  const tone =
    status === "published" || status === "ready"
      ? "success"
      : status === "failed"
        ? "error"
        : "warn";
  return `<span class="pill ${tone}">${escapeHtml(status)}</span>`;
}

function generationPill(mode: Draft["generationMode"]): string {
  if (mode === "anthropic") {
    return `<span class="pill success">Claude</span>`;
  }
  if (mode === "fallback") {
    return `<span class="pill warn">Fallback</span>`;
  }
  return `<span class="pill">Manual</span>`;
}

function nav(active: string): string {
  const primary = [
    ["/", "Needs approval"],
    ["/scheduled", "Scheduled & history"],
    ["/deployed-apps", "Deployed apps"],
    ["/traffic", "Traffic"]
  ];
  const secondary = [
    ["/compose", "Compose"],
    ["/settings", "Settings"],
    ["/engagement", "Engagement"],
    ["/links", "Links"]
  ];

  return `
    <nav class="nav">
      ${primary
        .map(([href, label]) => `<a href="${href}" class="${active === href ? "active" : ""}">${label}</a>`)
        .join("")}
      <div class="nav-secondary">
        ${secondary
          .map(([href, label]) =>
            active === href
              ? `<strong><a href="${href}">${label}</a></strong>`
              : `<a href="${href}" class="muted">${label}</a>`
          )
          .join(" · ")}
      </div>
    </nav>
  `;
}

export function renderPage(input: {
  title: string;
  body: string;
  active: string;
  flash?: string;
  appName?: string;
  showBackLink?: boolean;
  /** Root page only: the tab title is just the brand name, not "{title} • {appName}". */
  bareTitle?: boolean;
}): string {
  const appName = input.appName ?? DEFAULT_APP_NAME;
  const pageTitle = input.bareTitle ? escapeHtml(appName) : `${escapeHtml(input.title)} • ${escapeHtml(appName)}`;
  return `<!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${pageTitle}</title>
        <link rel="stylesheet" href="/static/styles/app.css" />
      </head>
      <body>
        ${nav(input.active)}
        <main class="shell">
          ${input.flash ? `<div class="flash">${escapeHtml(input.flash)}</div>` : ""}
          ${input.showBackLink ? '<a href="/">‹ Back to Needs approval</a>' : ""}
          ${input.body}
        </main>
        <script src="/static/scripts/app.js"></script>
      </body>
    </html>`;
}

export interface TrafficSummary {
  products: number;
  pageviews7d: number | null;
  clicks7d: number;
  stalestSourceHours: number | null;
  failingSources: number;
}

// A null total means no data was collected, which is not the same as zero
// traffic. Rendering it as 0 would make a broken poller look like a dead week.
function statValue(value: number | null): string {
  return value === null ? "No data" : value.toLocaleString("en-US");
}

export interface NeedsApprovalProjectGroup {
  product: { id: string; name: string };
  drafts: Draft[];
}

function postPreview(draft: Draft, accountHandle: string | null | undefined): string {
  const segments = splitThreadSegments(draft.body, "");
  const topic = draft.hashtags.trim();
  return `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; min-width:0;">
          <div style="width:40px; height:40px; border-radius:50%; background:#d9d9d9; flex-shrink:0;"></div>
          <strong>${escapeHtml(accountHandle ? "@" + accountHandle : "@yourbrand")}</strong>
          ${topic
            ? `<span style="color:#999999;" aria-hidden="true">›</span><span style="color:#0095f6; font-weight:600;">${escapeHtml(topic)}</span>`
            : ""}
        </div>
        <span style="color:#8e8e8e; font-size:18px; flex-shrink:0;" aria-hidden="true">⋯</span>
      </div>
      <p style="white-space: pre-wrap; margin:0;">${linkifyBody(draft.body)}</p>
      ${segments.length > 1 ? `<p class="muted" style="margin:0;">Posts as a ${segments.length}-part thread</p>` : ""}`;
}

function draftCard(draft: Draft, accountHandle: string | null | undefined, blockedDraftIds: string[], failedJobsByDraft: Map<string, string>): string {
  const topic = draft.hashtags.trim();
  const failedError = failedJobsByDraft.get(draft.id);
  return `
    <article class="card" style="margin-bottom:18px; display:flex; flex-direction:column; gap:14px;">
      ${postPreview(draft, accountHandle)}
      ${blockedDraftIds.includes(draft.id) ? `<span class="pill error">a schedule fired and was blocked</span>` : ""}
      ${failedError ? `<span class="pill error">Last publish attempt failed — ${escapeHtml(failedError)}</span>` : ""}
      ${topic ? "" : `<span class="pill error">Missing topic tag — add one before this can be approved</span>`}
      <hr style="border:none; border-top:1px solid var(--line); margin:0;" />
      <div style="display:flex; gap:14px; align-items:center; flex-wrap:wrap;">
        <form method="post" action="/drafts/${escapeHtml(draft.id)}/approve" style="margin:0;">
          <button class="button" type="submit">Approve</button>
        </form>
        <a class="button secondary" href="/drafts?draftId=${escapeHtml(draft.id)}">Edit</a>
        <form method="post" action="/drafts/${escapeHtml(draft.id)}/delete" style="margin:0;">
          <button class="danger" type="submit" data-confirm="Reject and delete this draft?">Reject</button>
        </form>
      </div>
    </article>`;
}

function needsApprovalSection(
  heading: string,
  drafts: Draft[],
  accountHandle: string | null | undefined,
  blockedDraftIds: string[],
  failedJobsByDraft: Map<string, string>
): string {
  return `
    <details open style="margin-bottom:18px;">
      <summary style="cursor:pointer; font-weight:600; padding:6px 0;">${escapeHtml(heading)} <span class="muted">(${drafts.length})</span></summary>
      <div style="margin-top:12px;">
        ${drafts.map((draft) => draftCard(draft, accountHandle, blockedDraftIds, failedJobsByDraft)).join("")}
      </div>
    </details>`;
}

function approvedAwaitingScheduleCard(draft: Draft, accountHandle: string | null | undefined): string {
  return `
    <article class="card" style="margin-bottom:18px; display:flex; flex-direction:column; gap:14px;">
      ${postPreview(draft, accountHandle)}
      <hr style="border:none; border-top:1px solid var(--line); margin:0;" />
      <div style="display:flex; gap:14px; align-items:center; flex-wrap:wrap;">
        <form method="post" action="/drafts/${escapeHtml(draft.id)}/publish-now" style="margin:0;">
          <button class="button" type="submit">Publish now</button>
        </form>
        <a class="button secondary" href="/scheduled">Create a schedule</a>
      </div>
    </article>`;
}

function approvedAwaitingScheduleSection(drafts: Draft[], accountHandle: string | null | undefined): string {
  if (drafts.length === 0) return "";
  return `
    <details open style="margin-bottom:18px;">
      <summary style="cursor:pointer; font-weight:600; padding:6px 0;">Approved — awaiting schedule <span class="muted">(${drafts.length})</span></summary>
      <div style="margin-top:12px;">
        ${drafts.map((draft) => approvedAwaitingScheduleCard(draft, accountHandle)).join("")}
      </div>
    </details>`;
}

export function renderDashboardPage(input: {
  drafts: Draft[];
  schedules: ScheduleWithDraft[];
  jobs: PublishJob[];
  dryRunMode: boolean;
  isConnected: boolean;
  traffic: TrafficSummary;
  needsApprovalGroups: NeedsApprovalProjectGroup[];
  needsApprovalUnassigned: Draft[];
  blockedDraftIds: string[];
  approvedAwaitingSchedule: Draft[];
  failedJobsByDraft: Map<string, string>;
  upcoming: ScheduleWithDraft[];
  recent: Array<{ job: PublishJob; clicks: number | null }>;
  appName?: string;
  accountHandle?: string | null;
  defaultTimeZone: string;
}): string {
  const isEmpty = input.needsApprovalGroups.length === 0 && input.needsApprovalUnassigned.length === 0 && input.approvedAwaitingSchedule.length === 0;
  return renderPage({
    title: "Needs approval",
    active: "/",
    appName: input.appName,
    bareTitle: true,
    body: `
      <h2>Needs approval</h2>
      <p class="muted">Nothing publishes without an approval, and an approval covers exactly one post.</p>
      ${isEmpty ? `<p class="muted">Nothing waiting. All clear.</p>` : ""}
      ${input.needsApprovalGroups
        .map((group) => needsApprovalSection(group.product.name, group.drafts, input.accountHandle, input.blockedDraftIds, input.failedJobsByDraft))
        .join("")}
      ${input.needsApprovalUnassigned.length === 0
        ? ""
        : needsApprovalSection("Unassigned", input.needsApprovalUnassigned, input.accountHandle, input.blockedDraftIds, input.failedJobsByDraft)}
      ${approvedAwaitingScheduleSection(input.approvedAwaitingSchedule, input.accountHandle)}

      <section class="grid three" style="margin-top: 18px;">
        <article class="card">
          <h2>Pageviews, 7 days</h2>
          <p class="stat">${statValue(input.traffic.pageviews7d)}</p>
          <p class="muted">Across ${input.traffic.products} product${input.traffic.products === 1 ? "" : "s"}. <a href="/traffic">See the breakdown</a>.</p>
        </article>
        <article class="card">
          <h2>Link clicks, 7 days</h2>
          <p class="stat">${input.traffic.clicks7d.toLocaleString("en-US")}</p>
          <p class="muted">${input.traffic.stalestSourceHours === null ? "No source has reported yet." : `Freshest data is ${input.traffic.stalestSourceHours}h old.`}</p>
        </article>
        <article class="card">
          <h2>Publish mode</h2>
          <p class="stat">${input.dryRunMode ? "Dry run" : "Live"}</p>
          <p class="muted">${input.isConnected ? "Threads account connected." : "Threads account not connected yet."}</p>
          ${input.traffic.failingSources > 0
            ? `<p class="pill error">${input.traffic.failingSources} source${input.traffic.failingSources === 1 ? "" : "s"} failing</p>`
            : ""}
        </article>
      </section>

      <section class="grid two" style="margin-top:18px;">
        <article class="card">
          <h2>Scheduled next</h2>
          ${input.upcoming.length === 0 ? `<p class="muted">Nothing scheduled.</p>` : ""}
          ${input.upcoming.map((s) => `
            <div style="padding:10px 0; border-bottom:1px solid var(--line);">
              <strong>${escapeHtml(s.draftTitle)}</strong>
              <p class="muted mono">${timeCell(s.nextRunAt, s.timeZone)}</p>
            </div>`).join("")}
        </article>
        <article class="card">
          <h2>Recently published</h2>
          ${input.recent.length === 0 ? `<p class="muted">Nothing published yet.</p>` : ""}
          ${input.recent.map((r) => `
            <div style="padding:10px 0; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
              <a href="/drafts?draftId=${escapeHtml(r.job.draftId)}" style="text-decoration:none; color:inherit;">${statusPill(r.job.status)} <span class="mono">${timeCell(r.job.createdAt, input.defaultTimeZone)}</span></a>
              <span style="display:flex; gap:12px; align-items:center;">
                ${r.job.publishedUrl ? `<a href="${safeHref(r.job.publishedUrl)}" target="_blank" rel="noreferrer">Open post</a>` : ""}
                ${r.clicks === null ? `<span class="muted">no link</span>` : `${r.clicks.toLocaleString("en-US")} clicks`}
              </span>
            </div>`).join("")}
        </article>
      </section>
    `
  });
}

export function renderDraftsPage(input: {
  drafts: Draft[];
  selectedDraft: Draft | null;
  settings: AppSettings;
  flash?: string;
  appName?: string;
}): string {
  const draft = input.selectedDraft;
  // Matches the real publish segmentation (enqueueJob in worker/app.ts, and
  // the Needs Approval card above) — the tag rides on topic_tag, not inline
  // text, so it must never affect where a thread splits into segments.
  const segmentPreview = draft ? splitThreadSegments(draft.body, "") : [];

  return renderPage({
    title: "Drafts",
    active: "/drafts",
    appName: input.appName,
    flash: input.flash,
    showBackLink: true,
    body: `
      <section class="grid two">
        <article class="card">
          <h2>Generate with Claude</h2>
          <form method="post" action="/drafts/generate" data-generate-form>
            <label>Paste JSON (optional)
              <textarea name="inputJson" data-json-input placeholder='{"topic":"Interesting facts about Vancouver","sourceUrl":"","audience":"Curious locals","tone":"Playful","notes":"Share 3 to 5 surprising facts."}'></textarea>
            </label>
            <p class="muted">If you paste JSON here, it overrides the fields below.</p>
            <label>Topic<input name="topic" data-generation-field="topic" placeholder="What should this post be about?" required /></label>
            <label>Source URL<input name="sourceUrl" placeholder="https://example.com/article" /></label>
            <label>Audience<input name="audience" value="${escapeHtml(input.settings.defaultAudience)}" /></label>
            <label>Tone<input name="tone" value="${escapeHtml(input.settings.defaultTone)}" /></label>
            <label>Notes<textarea name="notes" placeholder="Angles, claims to avoid, CTA, proof points"></textarea></label>
            <div class="actions">
              <button type="submit">Generate draft</button>
            </div>
          </form>
        </article>
        <article class="card">
          <h2>${draft ? "Edit draft" : "New manual draft"}</h2>
          <form method="post" action="/drafts/save">
            <input type="hidden" name="id" value="${escapeHtml(draft?.id ?? "")}" />
            <label>Title<input name="title" value="${escapeHtml(draft?.title ?? "")}" /></label>
            <label>Prompt<textarea name="prompt">${escapeHtml(draft?.prompt ?? "")}</textarea></label>
            <label>Body<textarea name="body" required>${escapeHtml(draft?.body ?? "")}</textarea></label>
            <label>Topic tag<input name="hashtags" value="${escapeHtml(draft?.hashtags ?? "")}" placeholder="buildinpublic" /><span class="muted">Threads only uses one tag per post — no "#", 50 characters max.</span></label>
            <label>Source URL<input name="sourceUrl" value="${escapeHtml(draft?.sourceUrl ?? "")}" /></label>
            <label>Audience<input name="audience" value="${escapeHtml(draft?.audience ?? "")}" /></label>
            <label>Tone<input name="tone" value="${escapeHtml(draft?.tone ?? "")}" /></label>
            <label>Notes<textarea name="notes">${escapeHtml(draft?.notes ?? "")}</textarea></label>
            ${draft ? `<p class="muted">Generated via: ${escapeHtml(draft.generationMode)}${draft.generationDetail ? ` • ${escapeHtml(draft.generationDetail)}` : ""}</p>` : ""}
            <div class="actions">
              <button type="submit">Save draft</button>
              ${draft ? `<button class="secondary" formaction="/drafts/${draft.id}/publish-now" formmethod="post">Publish now</button>` : ""}
              ${draft ? `<button class="danger" formaction="/drafts/${draft.id}/delete" formmethod="post" data-confirm="Delete this draft?">Delete</button>` : ""}
            </div>
          </form>
        </article>
      </section>
      <section class="grid two" style="margin-top: 18px;">
        <article class="card">
          <h2>Saved drafts</h2>
          ${input.drafts.length === 0 ? "<p class='muted'>No drafts saved yet.</p>" : ""}
          <table>
            <thead><tr><th>Title</th><th>Status</th><th>Updated</th></tr></thead>
            <tbody>
              ${input.drafts
                .map(
                  (saved) => `
                    <tr>
                      <td><a href="/drafts?draftId=${saved.id}">${escapeHtml(saved.title)}</a></td>
                      <td>${statusPill(saved.status)} ${generationPill(saved.generationMode)}</td>
                      <td class="mono">${escapeHtml(saved.updatedAt)}</td>
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        </article>
        <article class="card">
          <h2>Thread preview</h2>
          ${segmentPreview.length === 0 ? "<p class='muted'>Select or create a draft to preview segments.</p>" : ""}
          ${segmentPreview
            .map(
              (segment, index) => `
                <div style="padding: 12px 0; border-bottom: 1px solid rgba(57,45,31,0.12);">
                  <p class="pill">${index + 1}/${segmentPreview.length}</p>
                  <p style="white-space: pre-wrap;">${escapeHtml(segment)}</p>
                  <p class="muted mono">${segment.length} chars</p>
                </div>
              `
            )
            .join("")}
        </article>
      </section>
    `
  });
}

export function renderSettingsPage(input: {
  settings: AppSettings;
  connectionLabel: string;
  hasThreadsEnv: boolean;
  hasAnthropicEnv: boolean;
  flash?: string;
  appName?: string;
}): string {
  return renderPage({
    title: "Settings",
    active: "/settings",
    appName: input.appName,
    flash: input.flash,
    showBackLink: true,
    body: `
      <section class="grid two">
        <article class="card">
          <h2>Brand settings</h2>
          <form method="post" action="/settings">
            <label>Brand name<input name="brandName" value="${escapeHtml(input.settings.brandName)}" required /></label>
            <label>Brand voice<textarea name="brandVoice">${escapeHtml(input.settings.brandVoice)}</textarea></label>
            <label>Default audience<input name="defaultAudience" value="${escapeHtml(input.settings.defaultAudience)}" /></label>
            <label>Default tone<input name="defaultTone" value="${escapeHtml(input.settings.defaultTone)}" /></label>
            <label>Website URL<input name="websiteUrl" value="${escapeHtml(input.settings.websiteUrl)}" /></label>
            <label>Call to action<textarea name="callToAction">${escapeHtml(input.settings.callToAction)}</textarea></label>
            <label>Signature<input name="signature" value="${escapeHtml(input.settings.signature)}" /></label>
            <label>Posting goals<textarea name="postingGoals">${escapeHtml(input.settings.postingGoals)}</textarea></label>
            <label><input type="checkbox" name="dryRunMode" ${input.settings.dryRunMode ? "checked" : ""} /> Keep publishing in dry-run mode</label>
            <div class="actions"><button type="submit">Save settings</button></div>
          </form>
        </article>
        <article class="card">
          <h2>Integration status</h2>
          <p><strong>Anthropic:</strong> ${input.hasAnthropicEnv ? "configured" : "placeholder mode"}</p>
          <p><strong>Threads app env:</strong> ${input.hasThreadsEnv ? "configured" : "missing values"}</p>
          <p><strong>Threads account:</strong> ${escapeHtml(input.connectionLabel)}</p>
          <div class="actions">
            <a class="button ${input.hasThreadsEnv ? "" : "secondary"}" href="/auth/threads/start">Connect Threads account</a>
          </div>
          <p class="muted">If env values are missing, the connect flow will stop with a helpful error instead of failing silently.</p>
        </article>
      </section>
    `
  });
}
