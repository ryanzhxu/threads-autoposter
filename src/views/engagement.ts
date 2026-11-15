import { escapeHtml, renderPage, safeHref } from "./render.js";
import type { EngagementCandidate } from "../../worker/engagement/repository.js";

function engagementStatusPill(status: EngagementCandidate["status"]): string {
  const tone = status === "replied" ? "success" : status === "failed" ? "error" : "warn";
  const label = status === "replied" ? "surfaced" : status;
  return `<span class="pill ${tone}">${escapeHtml(label)}</span>`;
}

export function renderEngagementPage(input: {
  candidates: EngagementCandidate[];
  engagementEnabled: boolean;
  lastRunAt?: string | null;
  lastRunReason?: string | null;
  hasAnthropicEnv: boolean;
  hasResendEnv: boolean;
  flash?: string;
  appName?: string;
}): string {
  return renderPage({
    title: "Engagement",
    active: "/engagement",
    appName: input.appName,
    flash: input.flash,
    body: `
      <p class="muted">Last ran: ${escapeHtml(input.lastRunAt ?? "never")} — ${escapeHtml(input.lastRunReason ?? "no result recorded")}</p>
      <p class="muted"><strong>Anthropic:</strong> ${input.hasAnthropicEnv ? "configured" : "missing"}</p>
      <p class="muted"><strong>Resend:</strong> ${input.hasResendEnv ? "configured" : "missing"}</p>
      <section class="grid two">
        <article class="card">
          <h2>Digest switch</h2>
          <form method="post" action="/engagement/toggle">
            <label><input type="checkbox" name="engagementEnabled" ${input.engagementEnabled ? "checked" : ""} /> Enable daily AI-app research digest</label>
            <div class="actions"><button type="submit">Save</button></div>
          </form>
        </article>
        <article class="card">
          <h2>Add a post manually</h2>
          <form method="post" action="/engagement/submit">
            <label>Threads post URL<input name="postUrl" placeholder="https://www.threads.net/@someone/post/xyz" required /></label>
            <div class="actions"><button type="submit">Add</button></div>
          </form>
        </article>
      </section>
      <section class="card" style="margin-top: 18px;">
        <h2>Recent candidates</h2>
        ${input.candidates.length === 0 ? "<p class='muted'>No candidates yet.</p>" : ""}
        <table>
          <thead><tr><th>Source</th><th>Status</th><th>Post</th><th>Summary</th><th>Error</th></tr></thead>
          <tbody>
            ${input.candidates
              .map(
                (candidate) => `
                  <tr>
                    <td>${escapeHtml(candidate.source)}</td>
                    <td>${engagementStatusPill(candidate.status)}</td>
                    <td><a href="${safeHref(candidate.postUrl)}" target="_blank" rel="noreferrer">${escapeHtml(candidate.postUrl)}</a></td>
                    <td>${escapeHtml(candidate.summary)}</td>
                    <td class="muted">${escapeHtml(candidate.errorMessage)}</td>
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
