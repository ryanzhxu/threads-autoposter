import { localDateString } from "../lib/time.js";
import type { Draft, PublishJobWithDraft, ScheduleWithDraft } from "../types/domain.js";
import { escapeHtml, MONTH_NAMES, renderPage, statusPill, timeCell } from "./render.js";

export function renderScheduledHistoryPage(input: {
  drafts: Draft[];
  schedules: ScheduleWithDraft[];
  jobs: PublishJobWithDraft[];
  defaultTimeZone: string;
  flash?: string;
  appName?: string;
}): string {
  return renderPage({
    title: "Scheduled & history",
    active: "/scheduled",
    appName: input.appName,
    flash: input.flash,
    body: `
      <h2>Scheduled</h2>
      <section class="grid two">
        <article class="card">
          <h3>Create schedule</h3>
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
          <h3>How scheduling works</h3>
          <p class="muted">The worker checks due schedules on an interval, creates a queued publish job, then either simulates or live-publishes it depending on your settings and connection status.</p>
          <p class="muted">For one-time schedules, the entry is disabled after it fires. Recurring schedules automatically compute the next run.</p>
        </article>
      </section>
      <section class="card" style="margin-top: 18px;">
        <h3>Saved schedules</h3>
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
                    <td>${timeCell(schedule.nextRunAt, schedule.timeZone)}</td>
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

      <h2>History</h2>
      <section class="card">
        <h3>Publish history</h3>
        ${input.jobs.length === 0 ? "<p class='muted'>No jobs yet.</p>" : ""}
        <table>
          <thead><tr><th>Mode</th><th>Draft</th><th>Status</th><th>Created</th><th>Result</th></tr></thead>
          <tbody>
            ${input.jobs
              .map(
                (job) => `
                  <tr>
                    <td>${escapeHtml(job.mode)}</td>
                    <td>${job.draftTitle ? `<a href="/drafts?draftId=${escapeHtml(job.draftId)}">${escapeHtml(job.draftTitle)}</a>` : `<span class="muted">(deleted draft)</span>`}</td>
                    <td>${statusPill(job.status)}</td>
                    <td class="mono">${timeCell(job.createdAt, input.defaultTimeZone)}</td>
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
