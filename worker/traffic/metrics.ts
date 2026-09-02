export type TrafficTier = "cloudflare_zone" | "app_endpoint";

// Cloudflare sees requests to a zone. It cannot see what a request meant.
// "visits" is deliberately absent: the zone analytics API reports requests,
// page views, and unique visitors. Publishing a "visits" number Cloudflare
// never produced would be an invented metric.
export type CloudflareMetric = "pageviews" | "unique_visitors" | "requests";

// Only the app knows a game was played or an account was created.
export type AppMetric = "signups" | "plays" | "sessions" | "returning_users";

export type TrafficMetric = CloudflareMetric | AppMetric;

export const CLOUDFLARE_METRICS: readonly CloudflareMetric[] = [
  "pageviews",
  "unique_visitors",
  "requests"
];

export const APP_METRICS: readonly AppMetric[] = [
  "signups",
  "plays",
  "sessions",
  "returning_users"
];

export class MetricOwnershipError extends Error {
  constructor(
    readonly metric: string,
    readonly attemptedTier: TrafficTier,
    readonly owningTier: TrafficTier | null
  ) {
    super(
      owningTier === null
        ? `Metric "${metric}" is owned by no tier, so ${attemptedTier} may not write it.`
        : `Metric "${metric}" is owned by ${owningTier}, so ${attemptedTier} may not write it.`
    );
    this.name = "MetricOwnershipError";
  }
}

export function ownerOf(metric: string): TrafficTier | null {
  if ((CLOUDFLARE_METRICS as readonly string[]).includes(metric)) return "cloudflare_zone";
  if ((APP_METRICS as readonly string[]).includes(metric)) return "app_endpoint";
  return null;
}

export function assertMetricOwnership(
  metric: string,
  tier: TrafficTier
): asserts metric is TrafficMetric {
  const owner = ownerOf(metric);
  if (owner !== tier) {
    throw new MetricOwnershipError(metric, tier, owner);
  }
}
