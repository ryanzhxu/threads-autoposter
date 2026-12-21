import type { DeployedApp } from "../../worker/deployed-apps/cloudflare.js";
import { escapeHtml, renderPage, safeHref, timeCell } from "./render.js";

// Cloudflare's own timestamps (modified_on) are UTC ISO strings; this page has
// no per-schedule time zone of its own, so it formats into the app's
// DEFAULT_TIME_ZONE instead, the same source scheduled-history falls back to.
function lastDeployCell(lastDeployAt: string | null, timeZone: string): string {
  return lastDeployAt ? timeCell(lastDeployAt, timeZone) : "—";
}

// Reports the Cloudflare resource kind honestly (Pages vs Worker) rather
// than claiming a role (frontend/API) - a Worker here might be a pure API,
// a combined frontend+API, or something else entirely, and guessing wrong
// is exactly the mistake this grouping redesign was asked to fix.
function kindLabel(kind: DeployedApp["kind"]): string {
  return kind === "worker" ? "Worker" : "Pages";
}

// A resource's own Cloudflare project/script name is often a stale internal
// codename (e.g. a Pages project still called "playorbit" long after the
// product itself was renamed to Quirky) - Cloudflare doesn't let that name
// be changed without recreating the resource, so this labels the resource
// by its actual public hostname instead, which is what the name was always
// standing in for. Falls back to the raw name only when no hostname resolved.
function resourceIdentifier(app: DeployedApp): string {
  if (app.url) {
    try {
      return new URL(app.url).hostname;
    } catch {
      // fall through to the raw name
    }
  }
  return app.name;
}

function sourcePill(kind: DeployedApp["kind"]): string {
  return kind === "worker" ? "Cloudflare Worker" : "Cloudflare Pages";
}

function statusPill(status: DeployedApp["status"]): string {
  const tone = status === "live" ? "success" : status === "building" ? "warn" : "error";
  return `<span class="pill ${tone}">${escapeHtml(status)}</span>`;
}

// A project's single status pill reflects the resource most in need of
// attention, not just the first one in the list - a failed resource should
// never be hidden behind a sibling resource that happens to be live.
function worstStatus(apps: DeployedApp[]): DeployedApp["status"] {
  if (apps.some((app) => app.status === "failed")) return "failed";
  if (apps.some((app) => app.status === "building")) return "building";
  return "live";
}

export interface DeployedAppsProjectGroup {
  product: { id: string; name: string; url: string };
  apps: DeployedApp[];
}

function resourceRow(app: DeployedApp, defaultTimeZone: string): string {
  return `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding-left:16px; flex-wrap:wrap;">
        <span>${kindLabel(app.kind)} · ${escapeHtml(resourceIdentifier(app))}</span>
        <span style="display:flex; gap:14px; align-items:center;">
          <span class="muted">${lastDeployCell(app.lastDeployAt, defaultTimeZone)}</span>
          <a class="muted" href="/deployed-apps/${encodeURIComponent(app.id)}">Details</a>
        </span>
      </div>`;
}

function projectCard(group: DeployedAppsProjectGroup, defaultTimeZone: string): string {
  return `
    <article class="card" style="margin-bottom:18px; display:flex; flex-direction:column; gap:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <strong>${escapeHtml(group.product.name)}</strong>
        <div style="display:flex; gap:10px; align-items:center;">
          ${statusPill(worstStatus(group.apps))}
          <a class="button" href="${safeHref(group.product.url)}" target="_blank" rel="noreferrer">Visit ${escapeHtml(group.product.name)} ↗</a>
        </div>
      </div>
      <hr style="border:none; border-top:1px solid var(--line); margin:0;" />
      ${group.apps.map((app) => resourceRow(app, defaultTimeZone)).join("")}
    </article>`;
}

function ungroupedCard(app: DeployedApp, defaultTimeZone: string): string {
  return `
    <article class="card" style="margin-bottom:18px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
      <div>
        <strong>${escapeHtml(resourceIdentifier(app))} (${kindLabel(app.kind)})</strong>
        <p class="muted" style="margin:0;">No product registered for this hostname yet · ${lastDeployCell(app.lastDeployAt, defaultTimeZone)}</p>
      </div>
      <a class="button secondary" href="/products">Register as a project</a>
    </article>`;
}

export function renderDeployedAppsPage(input: {
  groups: DeployedAppsProjectGroup[];
  ungrouped: DeployedApp[];
  loadError?: string;
  appName?: string;
  flash?: string;
  defaultTimeZone: string;
}): string {
  const isEmpty = input.groups.length === 0 && input.ungrouped.length === 0;

  const body = input.loadError
    ? `
      <article class="card">
        <h2>Deployed apps</h2>
        <p class="pill error">Couldn't load deployed apps: ${escapeHtml(input.loadError)}</p>
      </article>
    `
    : `
      <article class="card" style="margin-bottom:18px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h2>Deployed apps</h2>
          <a href="/deployed-apps">Rescan</a>
        </div>
        ${isEmpty ? `<p class="muted">No deployed apps found.</p>` : ""}
      </article>
      ${input.groups.map((group) => projectCard(group, input.defaultTimeZone)).join("")}
      ${input.ungrouped.length === 0
        ? ""
        : `
          <h3 style="margin-top:18px;">Not yet linked to a project</h3>
          ${input.ungrouped.map((app) => ungroupedCard(app, input.defaultTimeZone)).join("")}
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
        <p><strong>URL:</strong> ${app.url ? `<a href="${safeHref(app.url)}" target="_blank" rel="noreferrer">${escapeHtml(app.url)}</a>` : "—"}</p>
        <p><strong>Last deploy:</strong> <span class="mono">${lastDeployCell(app.lastDeployAt, input.defaultTimeZone)}</span></p>
      </article>
    `
  });
}
