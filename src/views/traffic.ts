import { escapeHtml, renderPage, safeHref } from "./render.js";
import { formatDateTime } from "../lib/time.js";
import type { Product, TrafficSource } from "../../worker/traffic/repository.js";
import type { Link } from "../../worker/links.js";

export interface ProductTraffic {
  // Narrowed to the fields this view actually reads, so either a Product
  // (legacy) or a DeployedApp (Task 6) can be passed in without a new type.
  product: { name: string; url: string };
  series: Record<string, Array<{ date: string; value: number | null }>>;
  sources: TrafficSource[];
}

export interface TrafficPageInput {
  products: ProductTraffic[];
  days: number;
  defaultTimeZone: string;
  appName?: string;
  flash?: string;
  loadError?: string;
}

const TIER_LABEL: Record<string, string> = {
  cloudflare_zone: "Cloudflare",
  app_endpoint: "App endpoint"
};

const METRIC_TIER: Record<string, string> = {
  pageviews: "cloudflare_zone",
  unique_visitors: "cloudflare_zone",
  requests: "cloudflare_zone",
  signups: "app_endpoint",
  plays: "app_endpoint",
  sessions: "app_endpoint",
  returning_users: "app_endpoint"
};

// Hand-rolled inline SVG. No chart library, so nothing new to load and nothing
// to break under the Worker's asset serving.
// A null value is a gap and is never interpolated: drawing through it would
// claim data that was never collected.
export function sparkline(points: Array<{ date: string; value: number | null }>): string {
  const width = 320;
  const height = 56;
  const known = points.filter((p): p is { date: string; value: number } => p.value !== null);

  if (known.length === 0) {
    return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" role="img" aria-label="No data">
      <text x="4" y="32" font-size="12" fill="currentColor" opacity="0.5">No data</text></svg>`;
  }

  const max = Math.max(...known.map((p) => p.value));
  const min = Math.min(...known.map((p) => p.value));
  const span = max - min || 1;
  const step = points.length > 1 ? width / (points.length - 1) : 0;

  const xy = (index: number, value: number) => ({
    x: Math.round(index * step * 10) / 10,
    y: Math.round((height - 6 - ((value - min) / span) * (height - 12)) * 10) / 10
  });

  // Split into runs of consecutive known values. Each run of two or more
  // becomes a polyline; a lone point becomes a dot.
  const runs: Array<Array<{ x: number; y: number }>> = [];
  let run: Array<{ x: number; y: number }> = [];
  points.forEach((point, index) => {
    if (point.value === null) {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push(xy(index, point.value));
  });
  if (run.length > 0) runs.push(run);

  const shapes = runs
    .map((segment) =>
      segment.length === 1
        ? `<circle cx="${segment[0].x}" cy="${segment[0].y}" r="2.5" fill="var(--accent)" />`
        : `<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${segment.map((p) => `${p.x},${p.y}`).join(" ")}" />`
    )
    .join("");

  const label = `${points[0].date} to ${points[points.length - 1].date}, high ${max}, low ${min}`;
  return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">${shapes}</svg>`;
}

function metricBlock(metric: string, points: Array<{ date: string; value: number | null }>): string {
  const known = points.filter((p) => p.value !== null);
  const gaps = points.length - known.length;
  const total = known.reduce((sum, p) => sum + (p.value ?? 0), 0);
  const tier = TIER_LABEL[METRIC_TIER[metric] ?? ""] ?? "Unknown tier";

  return `
    <div style="padding: 12px 0; border-bottom: 1px solid var(--line);">
      <div style="display:flex; justify-content:space-between; align-items:baseline; gap:12px;">
        <strong>${escapeHtml(metric)}</strong>
        <span>
          <span class="pill">${escapeHtml(tier)}</span>
          ${gaps > 0 ? `<span class="pill gap">${gaps} day${gaps === 1 ? "" : "s"} with no data</span>` : ""}
        </span>
      </div>
      <p class="stat" style="margin:6px 0;">${known.length === 0 ? "No data" : total.toLocaleString("en-US")}</p>
      ${sparkline(points)}
    </div>`;
}

function sourceBlock(sources: TrafficSource[], defaultTimeZone: string): string {
  if (sources.length === 0) {
    return `<p class="muted">No traffic source is configured for this product yet.</p>`;
  }

  return `<div class="table-scroll"><table class="table">
    <thead><tr><th>Source</th><th>Tier</th><th>Last poll</th><th>State</th></tr></thead>
    <tbody>
      ${sources
        .map(
          (source) => `<tr>
            <td>${escapeHtml(source.label || source.id)}</td>
            <td>${escapeHtml(TIER_LABEL[source.kind] ?? source.kind)}</td>
            <td class="mono">${source.lastPolledAt ? escapeHtml(formatDateTime(source.lastPolledAt, defaultTimeZone)) : "never"}</td>
            <td>${source.lastError ? `<span class="pill error">${escapeHtml(source.lastError)}</span>` : `<span class="pill success">ok</span>`}</td>
          </tr>`
        )
        .join("")}
    </tbody>
  </table></div>`;
}

export function renderTrafficPage(input: TrafficPageInput): string {
  const body = input.loadError
    ? `
      <article class="card">
        <h2>Traffic</h2>
        <p class="pill error">Couldn't load deployed apps: ${escapeHtml(input.loadError)}</p>
      </article>
    `
    : `<p class="muted">Last ${input.days} days. Cloudflare owns traffic metrics; app endpoints own product metrics. A day with no data is marked, never drawn as zero.</p>${input.products
        .map((entry) => {
          const metrics = Object.keys(entry.series).sort();
          return `
            <article class="card" style="margin-bottom: 18px;">
              <div style="display:flex; justify-content:space-between; align-items:baseline; gap:12px; flex-wrap:wrap;">
                <h2>${escapeHtml(entry.product.name)}</h2>
                <a class="mono" style="overflow-wrap:break-word; word-break:break-all;" href="${safeHref(entry.product.url)}">${escapeHtml(entry.product.url)}</a>
              </div>
              ${metrics.length === 0 ? `<p class="muted">No metrics recorded in the last ${input.days} days.</p>` : ""}
              ${metrics.map((metric) => metricBlock(metric, entry.series[metric])).join("")}
              <h3 style="margin-top:16px;">Sources</h3>
              ${sourceBlock(entry.sources, input.defaultTimeZone)}
            </article>`;
        })
        .join("")}`;

  return renderPage({
    title: "Traffic",
    active: "/traffic",
    appName: input.appName,
    flash: input.flash,
    body
  });
}

export function renderProductsPage(input: {
  products: Product[];
  appName?: string;
  flash?: string;
}): string {
  const rows = input.products
    .map(
      (product) => `<tr>
        <td>${escapeHtml(product.name)}</td>
        <td class="mono">${escapeHtml(product.slug)}</td>
        <td><a href="${safeHref(product.url)}">${escapeHtml(product.url)}</a></td>
        <td>${escapeHtml(product.status)}</td>
        <td>${escapeHtml(product.locales)}</td>
      </tr>`
    )
    .join("");

  return renderPage({
    title: "Products",
    active: "/products",
    appName: input.appName,
    flash: input.flash,
    showBackLink: true,
    body: `
      <article class="card">
        <h2>Registry</h2>
        ${input.products.length === 0 ? `<p class="muted">No product is registered yet.</p>` : ""}
        ${input.products.length === 0 ? "" : `<table class="table">
          <thead><tr><th>Name</th><th>Slug</th><th>URL</th><th>Status</th><th>Locales</th></tr></thead>
          <tbody>${rows}</tbody></table>`}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Add a product</h2>
        <form method="post" action="/products">
          <p><label>Name<br /><input name="name" required /></label></p>
          <p><label>Slug<br /><input name="slug" required pattern="[a-z0-9-]+" /></label></p>
          <p><label>URL<br /><input name="url" type="url" required /></label></p>
          <p><label>Locales<br /><input name="locales" placeholder="en,yue" /></label></p>
          <p><label>Positioning<br /><textarea name="positioning" rows="2"></textarea></label></p>
          <div class="actions"><button class="button" type="submit">Add product</button></div>
        </form>
      </article>`
  });
}

export function renderLinksPage(input: {
  links: Array<Link & { clicks: number }>;
  products: Product[];
  appUrl: string;
  appName?: string;
  flash?: string;
}): string {
  const nameOf = new Map(input.products.map((product) => [product.id, product.name]));

  const rows = input.links
    .map((link) => {
      const shortUrl = `${input.appUrl.replace(/\/$/, "")}/r/${link.code}`;
      return `<tr>
        <td class="mono">${escapeHtml(shortUrl)}</td>
        <td>${escapeHtml(nameOf.get(link.productId) ?? link.productId)}</td>
        <td><a href="${safeHref(link.destinationUrl)}">${escapeHtml(link.destinationUrl)}</a></td>
        <td>${escapeHtml([link.utmSource, link.utmMedium, link.utmCampaign].filter(Boolean).join(" / "))}</td>
        <td class="num">${link.clicks.toLocaleString("en-US")}</td>
      </tr>`;
    })
    .join("");

  return renderPage({
    title: "Links",
    active: "/links",
    appName: input.appName,
    flash: input.flash,
    showBackLink: true,
    body: `
      <article class="card">
        <h2>Tagged short links</h2>
        <p class="muted">Clicks are the one signal every channel gives, including the channels with no API.</p>
        ${input.links.length === 0 ? `<p class="muted">No link has been created yet.</p>` : `<table class="table">
          <thead><tr><th>Short URL</th><th>Product</th><th>Destination</th><th>UTM</th><th class="num">Clicks</th></tr></thead>
          <tbody>${rows}</tbody></table>`}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Create a link</h2>
        <form method="post" action="/links">
          <p><label>Product<br /><select name="productId" required>
            ${input.products.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`).join("")}
          </select></label></p>
          <p><label>Destination URL<br /><input name="destinationUrl" type="url" required /></label></p>
          <p><label>Content reference<br /><input name="contentRef" placeholder="draft:2e3908e3" /></label></p>
          <p><label>utm_source<br /><input name="utmSource" placeholder="threads" /></label></p>
          <p><label>utm_medium<br /><input name="utmMedium" placeholder="social" /></label></p>
          <p><label>utm_campaign<br /><input name="utmCampaign" placeholder="orbit" /></label></p>
          <div class="actions"><button class="button" type="submit">Create link</button></div>
        </form>
      </article>`
  });
}
