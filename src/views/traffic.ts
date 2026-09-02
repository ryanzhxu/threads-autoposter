import { escapeHtml, renderPage, safeHref } from "./render.js";
import type { Product, TrafficSource } from "../../worker/traffic/repository.js";

export interface ProductTraffic {
  product: Product;
  series: Record<string, Array<{ date: string; value: number | null }>>;
  sources: TrafficSource[];
}

export interface TrafficPageInput {
  products: ProductTraffic[];
  days: number;
  appName?: string;
  flash?: string;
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

function sourceBlock(sources: TrafficSource[]): string {
  if (sources.length === 0) {
    return `<p class="muted">No traffic source is configured for this product yet.</p>`;
  }

  return `<table class="table">
    <thead><tr><th>Source</th><th>Tier</th><th>Last data</th><th>State</th></tr></thead>
    <tbody>
      ${sources
        .map(
          (source) => `<tr>
            <td>${escapeHtml(source.label || source.id)}</td>
            <td>${escapeHtml(TIER_LABEL[source.kind] ?? source.kind)}</td>
            <td class="mono">${escapeHtml(source.lastPolledAt ?? "never")}</td>
            <td>${source.lastError ? `<span class="pill error">${escapeHtml(source.lastError)}</span>` : `<span class="pill success">ok</span>`}</td>
          </tr>`
        )
        .join("")}
    </tbody>
  </table>`;
}

export function renderTrafficPage(input: TrafficPageInput): string {
  const body = input.products
    .map((entry) => {
      const metrics = Object.keys(entry.series).sort();
      return `
        <article class="card" style="margin-bottom: 18px;">
          <div style="display:flex; justify-content:space-between; align-items:baseline; gap:12px;">
            <h2>${escapeHtml(entry.product.name)}</h2>
            <a class="mono" href="${safeHref(entry.product.url)}">${escapeHtml(entry.product.url)}</a>
          </div>
          ${metrics.length === 0 ? `<p class="muted">No metrics recorded in the last ${input.days} days.</p>` : ""}
          ${metrics.map((metric) => metricBlock(metric, entry.series[metric])).join("")}
          <h3 style="margin-top:16px;">Sources</h3>
          ${sourceBlock(entry.sources)}
        </article>`;
    })
    .join("");

  return renderPage({
    title: "Traffic",
    active: "/traffic",
    appName: input.appName,
    flash: input.flash,
    body: `<p class="muted">Last ${input.days} days. Cloudflare owns traffic metrics; app endpoints own product metrics. A day with no data is marked, never drawn as zero.</p>${body}`
  });
}
