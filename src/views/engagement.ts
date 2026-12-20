import { escapeHtml, renderPage, safeHref } from "./render.js";
import type { EngagementCandidate, EngagementRun } from "../../worker/engagement/repository.js";

function engagementStatusPill(status: EngagementCandidate["status"]): string {
  const tone = status === "replied" ? "success" : status === "failed" ? "error" : "warn";
  const label = status === "replied" ? "surfaced" : status;
  return `<span class="pill ${tone}">${escapeHtml(label)}</span>`;
}

function runOutcomePill(outcome: string): string {
  const tone = outcome === "sent" ? "success" : outcome === "no_relevant_candidate" ? "warn" : "error";
  return `<span class="pill ${tone}">${escapeHtml(outcome)}</span>`;
}

function renderSurfacedPosts(posts: EngagementRun["surfacedPosts"]): string {
  if (posts.length === 0) return "<span class='muted'>—</span>";
  return posts
    .map((post) => {
      const link = `<a href="${safeHref(post.postUrl)}" target="_blank" rel="noreferrer">${escapeHtml(post.summary)}</a>`;
      const reply = post.draftReply ? `<br/><span class="muted">suggested reply: "${escapeHtml(post.draftReply)}"</span>` : "";
      return `${link}${reply}`;
    })
    .join("<br/>");
}

export function renderEngagementPage(input: {
  candidates: EngagementCandidate[];
  runs: EngagementRun[];
  engagementEnabled: boolean;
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
    showBackLink: true,
    body: `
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
        <h2>Run history</h2>
        ${input.runs.length === 0 ? "<p class='muted'>No runs yet.</p>" : ""}
        <table>
          <thead><tr><th>Ran at</th><th>Outcome</th><th>Posts sent that day</th></tr></thead>
          <tbody>
            ${input.runs
              .map(
                (run) => `
                  <tr>
                    <td>${escapeHtml(run.ranAt)}</td>
                    <td>${runOutcomePill(run.outcome)}</td>
                    <td>${renderSurfacedPosts(run.surfacedPosts)}</td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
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
