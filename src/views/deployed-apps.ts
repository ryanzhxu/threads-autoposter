import type { DeployedApp } from "../../worker/deployed-apps/cloudflare.js";
import { formatDateTime } from "../lib/time.js";
import { escapeHtml, renderPage } from "./render.js";

// Cloudflare's own timestamps (modified_on) are already UTC ISO strings, and this
// page has no per-schedule time zone of its own to format them in, unlike
// scheduled-history's formatDateTime(schedule.nextRunAt, schedule.timeZone).
const DISPLAY_TIME_ZONE = "UTC";

function lastDeployCell(lastDeployAt: string | null): string {
  return lastDeployAt ? escapeHtml(formatDateTime(lastDeployAt, DISPLAY_TIME_ZONE)) : "—";
}

function sourcePill(kind: DeployedApp["kind"]): string {
  return kind === "worker" ? "Cloudflare Worker" : "Cloudflare Pages";
}

function statusPill(status: DeployedApp["status"]): string {
  const tone = status === "live" ? "success" : status === "building" ? "warn" : "error";
  return `<span class="pill ${tone}">${escapeHtml(status)}</span>`;
}

export function renderDeployedAppsPage(input: {
  apps: DeployedApp[];
  loadError?: string;
  appName?: string;
  flash?: string;
}): string {
  const body = input.loadError
    ? `
      <article class="card">
        <h2>Deployed apps</h2>
        <p class="pill error">Couldn't load deployed apps: ${escapeHtml(input.loadError)}</p>
      </article>
    `
    : `
      <article class="card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h2>Deployed apps</h2>
          <a href="/deployed-apps">Rescan</a>
        </div>
        ${input.apps.length === 0
          ? `<p class="muted">No deployed apps found.</p>`
          : `
            <table>
              <thead><tr><th>Name</th><th>Source</th><th>Status</th><th>Last deploy</th></tr></thead>
              <tbody>
                ${input.apps
                  .map(
                    (app) => `
                      <tr>
                        <td><a href="/deployed-apps/${encodeURIComponent(app.id)}">${escapeHtml(app.name)}</a></td>
                        <td>${sourcePill(app.kind)}</td>
                        <td>${statusPill(app.status)}</td>
                        <td class="mono">${lastDeployCell(app.lastDeployAt)}</td>
                      </tr>
                    `
                  )
                  .join("")}
              </tbody>
            </table>
          `}
      </article>
    `;

  return renderPage({
    title: "Deployed apps",
    active: "/deployed-apps",
    appName: input.appName,
    flash: input.flash,
    body
  });
}

export function renderDeployedAppDetailPage(input: {
  app: DeployedApp;
  appName?: string;
  flash?: string;
}): string {
  const app = input.app;
  return renderPage({
    title: app.name,
    active: "/deployed-apps",
    appName: input.appName,
    flash: input.flash,
    body: `
      <p><a href="/deployed-apps">Back to Deployed apps</a></p>
      <article class="card">
        <h2>${escapeHtml(app.name)}</h2>
        <p><strong>Source:</strong> ${sourcePill(app.kind)}</p>
        <p><strong>Status:</strong> ${statusPill(app.status)}</p>
        <p><strong>URL:</strong> ${app.url ? `<a href="${escapeHtml(app.url)}" target="_blank" rel="noreferrer">${escapeHtml(app.url)}</a>` : "—"}</p>
        <p><strong>Last deploy:</strong> <span class="mono">${lastDeployCell(app.lastDeployAt)}</span></p>
      </article>
    `
  });
}
