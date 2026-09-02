import { APP_METRICS } from "./metrics.js";
import type { DailyPoint } from "./repository.js";
import type { FetchLike } from "./cloudflare.js";

export interface AttributionRow {
  date: string;
  code: string;
  metric: string;
  value: number;
}

interface StatsDay {
  date?: string;
  metrics?: Record<string, unknown>;
  by_attribution?: Record<string, Record<string, unknown>>;
}

const APP_METRIC_SET = new Set<string>(APP_METRICS);

export async function fetchAppEndpointDaily(options: {
  statsUrl: string;
  token: string;
  since: string;
  fetchImpl?: FetchLike;
}): Promise<{ points: DailyPoint[]; byAttribution: AttributionRow[] }> {
  const doFetch = options.fetchImpl ?? fetch;
  const url = `${options.statsUrl}?since=${encodeURIComponent(options.since)}`;

  const response = await doFetch(url, {
    headers: { Authorization: `Bearer ${options.token}` }
  });

  if (!response.ok) {
    throw new Error(`${options.statsUrl} returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { product?: string; days?: StatsDay[] };
  if (!Array.isArray(payload.days)) {
    throw new Error(`${options.statsUrl} returned no "days" array`);
  }

  const points: DailyPoint[] = [];
  const byAttribution: AttributionRow[] = [];

  for (const day of payload.days) {
    const date = day.date;
    if (!date) continue;

    for (const [metric, raw] of Object.entries(day.metrics ?? {})) {
      // An app that reports a Cloudflare-owned metric is dropped here rather
      // than rejected at the repository, so one bad key does not fail the poll.
      if (!APP_METRIC_SET.has(metric)) continue;
      if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
      points.push({ date, metric, value: raw, source: "app_endpoint" });
    }

    for (const [code, metrics] of Object.entries(day.by_attribution ?? {})) {
      for (const [metric, raw] of Object.entries(metrics ?? {})) {
        if (!APP_METRIC_SET.has(metric)) continue;
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        byAttribution.push({ date, code, metric, value: raw });
      }
    }
  }

  return { points, byAttribution };
}
