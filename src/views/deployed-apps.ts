import type { DeployedApp } from "../../worker/deployed-apps/cloudflare.js";
import { formatDateTime } from "../lib/time.js";
import { escapeHtml, renderPage, safeHref } from "./render.js";

// Cloudflare's own timestamps (modified_on) are UTC ISO strings; this page has
// no per-schedule time zone of its own, so it formats into the app's
// DEFAULT_TIME_ZONE instead, the same source scheduled-history falls back to.
function lastDeployCell(lastDeployAt: string | null, timeZone: string): string {
  return lastDeployAt ? escapeHtml(formatDateTime(lastDeployAt, timeZone)) : "—";
}

function sourcePill(kind: DeployedApp["kind"]): string {
  return kind === "worker" ? "Cloudflare Worker" : "Cloudflare Pages";
}

function statusPill(status: DeployedApp["status"]): string {
  const tone = status === "live" ? "success" : status === "building" ? "warn" : "error";
  return `<span class="pill ${tone}">${escapeHtml(status)}</span>`;
}

// A Pages app is what an actual user visits, so clicking it should go
// straight to the live page; a Worker is a backend/API server, so its
// primary action opens its root API URL instead. Neither link is a guess
// for Pages (Cloudflare reports its domain directly); for a Worker it may be
// a best-effort workers.dev guess (see resolveWorkerUrl in cloudflare.ts)
// when no custom domain is bound, hence "No public URL found" when neither
// resolved rather than fabricating one.
function appCard(app: DeployedApp, defaultTimeZone: string): string {
  const actionLabel = app.kind === "pages" ? "Visit site" : "Open API";
  return `
    <article class="card" style="margin-bottom:18px; display:flex; flex-direction:column; gap:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <strong>${escapeHtml(app.name)}</strong>
        ${statusPill(app.status)}
      </div>
      <p class="muted" style="margin:0;">Deployed ${lastDeployCell(app.lastDeployAt, defaultTimeZone)}</p>
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
        ${app.url
          ? `<a class="button" href="${safeHref(app.url)}" target="_blank" rel="noreferrer">${actionLabel} ↗</a>`
          : `<span class="muted">No public URL found</span>`}
        <a class="button secondary" href="/deployed-apps/${encodeURIComponent(app.id)}">Details</a>
      </div>
    </article>`;
}

export function renderDeployedAppsPage(input: {
  apps: DeployedApp[];
  loadError?: string;
  appName?: string;
  flash?: string;
  defaultTimeZone: string;
}): string {
  const pagesApps = input.apps.filter((app) => app.kind === "pages");
  const workerApps = input.apps.filter((app) => app.kind === "worker");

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
        ${input.apps.length === 0 ? `<p class="muted">No deployed apps found.</p>` : ""}
      </article>
      ${input.apps.length === 0
        ? ""
        : `
          <h3 style="margin-top:18px;">User-facing apps</h3>
          ${pagesApps.length === 0
            ? `<p class="muted">No user-facing apps found.</p>`
            : pagesApps.map((app) => appCard(app, input.defaultTimeZone)).join("")}

          <h3 style="margin-top:18px;">Backend &amp; APIs</h3>
          ${workerApps.length === 0
            ? `<p class="muted">No backend/API workers found.</p>`
            : workerApps.map((app) => appCard(app, input.defaultTimeZone)).join("")}
        `}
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
  defaultTimeZone: string;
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
        <p><strong>${app.kind === "pages" ? "Live URL" : "API root URL"}:</strong> ${app.url ? `<a href="${safeHref(app.url)}" target="_blank" rel="noreferrer">${escapeHtml(app.url)}</a>` : "—"}</p>
        <p><strong>Last deploy:</strong> <span class="mono">${lastDeployCell(app.lastDeployAt, input.defaultTimeZone)}</span></p>
      </article>
    `
  });
}
