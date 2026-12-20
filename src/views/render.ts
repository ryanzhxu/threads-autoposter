import { formatDateTime, localDateString } from "../lib/time.js";
import { splitThreadSegments } from "../lib/text.js";
import type { AppSettings, Draft, PublishJob, ScheduleWithDraft } from "../types/domain.js";

const DEFAULT_APP_NAME = "Flywheel";

const MONTH_NAMES = [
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

function statusPill(status: string): string {
  const tone =
    status === "published" || status === "ready"
      ? "success"
      : status === "failed"
        ? "error"
        : "warn";
  return `<span class="pill ${tone}">${escapeHtml(status)}</span>`;
}

function generationPill(mode: Draft["generationMode"]): string {
  if (mode === "gemini") {
    return `<span class="pill success">Gemini</span>`;
  }
  if (mode === "fallback") {
    return `<span class="pill warn">Fallback</span>`;
  }
  return `<span class="pill">Manual</span>`;
}

function nav(active: string): string {
  const items = [
    ["/", "Overview"],
    ["/compose", "Compose"],
    ["/traffic", "Traffic"],
    ["/products", "Products"],
    ["/links", "Links"],
    ["/drafts", "Drafts"],
    ["/schedules", "Schedules"],
    ["/history", "History"],
    ["/settings", "Settings"],
    ["/engagement", "Engagement"]
  ];

  return `
    <nav class="nav">
      ${items
        .map(([href, label]) => `<a href="${href}" class="${active === href ? "active" : ""}">${label}</a>`)
        .join("")}
    </nav>
  `;
}

export function renderPage(input: { title: string; body: string; active: string; flash?: string; appName?: string }): string {
  const appName = input.appName ?? DEFAULT_APP_NAME;
  return `<!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(input.title)} • ${escapeHtml(appName)}</title>
        <link rel="stylesheet" href="/static/styles/app.css" />
      </head>
      <body>
        <main class="shell">
          <section class="hero">
            <h1>${escapeHtml(appName)}</h1>
            <p>Watch traffic across the app portfolio, prepare promotion, and measure what worked.</p>
          </section>
          ${nav(input.active)}
          ${input.flash ? `<div class="flash">${escapeHtml(input.flash)}</div>` : ""}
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

export function renderDashboardPage(input: {
  drafts: Draft[];
  schedules: ScheduleWithDraft[];
  jobs: PublishJob[];
  dryRunMode: boolean;
  isConnected: boolean;
  traffic: TrafficSummary;
  needsApproval: Draft[];
  blockedDraftIds: string[];
  upcoming: ScheduleWithDraft[];
  recent: Array<{ job: PublishJob; clicks: number | null }>;
  appName?: string;
}): string {
  return renderPage({
    title: "Overview",
    active: "/",
    appName: input.appName,
    body: `
      <article class="card">
        <h2>Needs approval</h2>
        <p class="muted">Nothing publishes without an approval, and an approval covers exactly one post.</p>
        ${input.needsApproval.length === 0 ? `<p class="muted">Nothing waiting. All clear.</p>` : ""}
        ${input.needsApproval
          .map((draft) => {
            const segments = splitThreadSegments(draft.body, "");
            const topic = draft.hashtags.trim();
            return `
            <div style="padding:12px 0; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; gap:12px; align-items:flex-start;">
              <div>
                <div style="display:flex; gap:8px; align-items:center;">
                  <div style="width:32px; height:32px; border-radius:50%; background:#ccc;"></div>
                  <div>
                    <strong>@yourbrand</strong>
                    <p class="muted">Preview · not yet posted</p>
                  </div>
                </div>
                ${input.blockedDraftIds.includes(draft.id) ? `<span class="pill error">a schedule fired and was blocked</span>` : ""}
                <p>${escapeHtml(draft.body)}</p>
                ${segments.length > 1 ? `<p class="muted">Posts as a ${segments.length}-part thread</p>` : ""}
                ${topic
                  ? `<p class="muted">Posts to topic: ${escapeHtml(topic)}</p>`
                  : `<span class="pill error">Missing topic tag — add one before this can be approved</span>`}
              </div>
              <div style="display:flex; flex-direction:column; gap:8px; align-items:flex-end;">
                <form method="post" action="/drafts/${escapeHtml(draft.id)}/approve">
                  <button class="button" type="submit">Approve</button>
                </form>
                <form method="post" action="/drafts/${escapeHtml(draft.id)}/delete">
                  <button class="secondary" data-confirm="Reject and delete this draft?">Reject</button>
                </form>
                <a href="/drafts?draftId=${escapeHtml(draft.id)}">Edit</a>
              </div>
            </div>`;
          })
          .join("")}
      </article>

      <section class="grid two" style="margin-top:18px;">
        <article class="card">
          <h2>Scheduled next</h2>
          ${input.upcoming.length === 0 ? `<p class="muted">Nothing scheduled.</p>` : ""}
          ${input.upcoming.map((s) => `
            <div style="padding:10px 0; border-bottom:1px solid var(--line);">
              <strong>${escapeHtml(s.draftTitle)}</strong>
              <p class="muted mono">${escapeHtml(s.nextRunAt)}</p>
            </div>`).join("")}
        </article>
        <article class="card">
          <h2>Recently published</h2>
          ${input.recent.length === 0 ? `<p class="muted">Nothing published yet.</p>` : ""}
          ${input.recent.map((r) => `
            <div style="padding:10px 0; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; gap:12px;">
              <span>${statusPill(r.job.status)} <span class="mono">${escapeHtml(r.job.createdAt)}</span></span>
              <span>${r.clicks === null ? `<span class="muted">no link</span>` : `${r.clicks.toLocaleString("en-US")} clicks`}</span>
            </div>`).join("")}
        </article>
      </section>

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
  const segmentPreview = draft ? splitThreadSegments(draft.body, draft.hashtags) : [];

  return renderPage({
    title: "Drafts",
    active: "/drafts",
    appName: input.appName,
    flash: input.flash,
    body: `
      <section class="grid two">
        <article class="card">
          <h2>Generate with Gemini</h2>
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
            <label>Hashtags<input name="hashtags" value="${escapeHtml(draft?.hashtags ?? "")}" placeholder="#threads #ai" /></label>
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
                  <p>${escapeHtml(segment)}</p>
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

export function renderSchedulesPage(input: {
  drafts: Draft[];
  schedules: ScheduleWithDraft[];
  defaultTimeZone: string;
  flash?: string;
  appName?: string;
}): string {
  return renderPage({
    title: "Schedules",
    active: "/schedules",
    appName: input.appName,
    flash: input.flash,
    body: `
      <section class="grid two">
        <article class="card">
          <h2>Create schedule</h2>
          <form method="post" action="/schedules">
            <label>Draft
              <select name="draftId" required>
                <option value="">Choose a draft</option>
                ${input.drafts.map((draft) => `<option value="${draft.id}">${escapeHtml(draft.title)}</option>`).join("")}
              </select>
            </label>
            <label>Label<input name="label" placeholder="Weekday midday growth post" required /></label>
            <label>Schedule type
              <select name="scheduleType" required>
                <option value="once">Once</option>
                <option value="daily">Daily</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <label>Run at (for once)<input name="runAt" type="datetime-local" /></label>
            <label>Time of day (for recurring)<input name="timeOfDay" type="time" value="09:00" /></label>
            <label>Weekday numbers (for weekly)<input name="weekdays" value="1,3,5" placeholder="0=Sun, 1=Mon" /></label>
            <label>Time zone<input name="timeZone" value="${escapeHtml(input.defaultTimeZone)}" required /></label>
            <label><input type="checkbox" name="autoPublish" checked /> Auto-publish when due</label>
            <div class="actions">
              <button type="submit">Save schedule</button>
            </div>
          </form>
        </article>
        <article class="card">
          <h2>How scheduling works</h2>
          <p class="muted">The worker checks due schedules on an interval, creates a queued publish job, then either simulates or live-publishes it depending on your settings and connection status.</p>
          <p class="muted">For one-time schedules, the entry is disabled after it fires. Recurring schedules automatically compute the next run.</p>
        </article>
      </section>
      <section class="card" style="margin-top: 18px;">
        <h2>Saved schedules</h2>
        ${input.schedules.length > 0
          ? `
        <form id="schedule-filter" onsubmit="return false">
          <label>Date<input type="date" name="date" /></label>
          <label>Month
            <select name="month">
              <option value="">All months</option>
              ${MONTH_NAMES.map((monthName, index) => {
                const value = String(index + 1).padStart(2, "0");
                return `<option value="${value}">${monthName}</option>`;
              }).join("")}
            </select>
          </label>
          <div class="actions">
            <button type="button" id="schedule-filter-clear" class="secondary">Clear filter</button>
          </div>
        </form>
        `
          : ""}
        ${input.schedules.length === 0 ? "<p class='muted'>No schedules saved yet.</p>" : ""}
        <p class="muted" id="schedule-filter-empty" style="display: none;">No schedules match this filter.</p>
        <table>
          <thead><tr><th>Label</th><th>Draft</th><th>Next run</th><th>Status</th><th></th></tr></thead>
          <tbody id="schedule-filter-rows">
            ${input.schedules
              .map(
                (schedule) => `
                  <tr data-next-run-date="${localDateString(schedule.nextRunAt, schedule.timeZone)}">
                    <td>${escapeHtml(schedule.label)}<div class="muted">${escapeHtml(schedule.scheduleType)}</div></td>
                    <td>${escapeHtml(schedule.draftTitle)}</td>
                    <td>${escapeHtml(formatDateTime(schedule.nextRunAt, schedule.timeZone))}</td>
                    <td>${statusPill(schedule.isActive ? "active" : "paused")}</td>
                    <td>
                      <form method="post" action="/schedules/${schedule.id}/delete">
                        <button class="secondary" data-confirm="Delete this schedule?">Delete</button>
                      </form>
                    </td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </section>
    `
  });
}

export function renderHistoryPage(input: { jobs: PublishJob[]; flash?: string; appName?: string }): string {
  return renderPage({
    title: "History",
    active: "/history",
    appName: input.appName,
    flash: input.flash,
    body: `
      <section class="card">
        <h2>Publish history</h2>
        ${input.jobs.length === 0 ? "<p class='muted'>No jobs yet.</p>" : ""}
        <table>
          <thead><tr><th>Mode</th><th>Status</th><th>Created</th><th>Result</th></tr></thead>
          <tbody>
            ${input.jobs
              .map(
                (job) => `
                  <tr>
                    <td>${escapeHtml(job.mode)}</td>
                    <td>${statusPill(job.status)}</td>
                    <td class="mono">${escapeHtml(job.createdAt)}</td>
                    <td>
                      ${job.publishedUrl ? `<a href="${escapeHtml(job.publishedUrl)}" target="_blank" rel="noreferrer">Open post</a>` : ""}
                      ${job.providerPostId ? `<div class="mono">${escapeHtml(job.providerPostId)}</div>` : ""}
                      ${job.errorMessage ? `<div class="muted">${escapeHtml(job.errorMessage)}</div>` : ""}
                    </td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </section>
    `
  });
}

export function renderSettingsPage(input: {
  settings: AppSettings;
  connectionLabel: string;
  hasThreadsEnv: boolean;
  hasGeminiEnv: boolean;
  flash?: string;
  appName?: string;
}): string {
  return renderPage({
    title: "Settings",
    active: "/settings",
    appName: input.appName,
    flash: input.flash,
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
          <p><strong>Gemini:</strong> ${input.hasGeminiEnv ? "configured" : "placeholder mode"}</p>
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
