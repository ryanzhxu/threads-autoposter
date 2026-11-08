import { CLOUDFLARE_METRICS } from "./metrics.js";
import type { DailyPoint } from "./repository.js";

export type FetchLike = typeof fetch;

const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";

const QUERY = `query($zoneTag:String!,$since:Date!,$until:Date!){
  viewer{
    zones(filter:{zoneTag:$zoneTag}){
      httpRequests1dGroups(limit:60,filter:{date_geq:$since,date_leq:$until}){
        dimensions{date}
        sum{pageViews requests}
        uniq{uniques}
      }
    }
  }
}`;

// httpRequests1dGroups rolls up the whole zone with no per-host dimension, so a
// zone shared by several subdomains (e.g. ryanxu.dev) cannot isolate one app's
// traffic with it. httpRequestsAdaptiveGroups can filter by clientRequestHTTPHost,
// but has no daily dimension of its own, so one query is made per calendar day
// and the loop does the bucketing httpRequests1dGroups gives for free.
//
// This dataset's schema (confirmed by introspecting ZoneHttpRequestsAdaptiveGroupsSum)
// has no pageViews field and no uniq block at all - those are curated fields unique to
// httpRequests1dGroups. The closest honest substitutes are the group's own `count`
// (every matching request, same meaning as sum.requests above) and `sum.visits`
// (Cloudflare's own new-session counter, the nearest per-host proxy for unique
// visitors). There is deliberately no per-host "pageviews" point: inventing one from
// raw request count would conflate page loads with every asset/API call.
const HOST_QUERY = `query($zoneTag:String!,$host:String!,$start:Time!,$end:Time!){
  viewer{
    zones(filter:{zoneTag:$zoneTag}){
      httpRequestsAdaptiveGroups(limit:1,filter:{clientRequestHTTPHost:$host,datetime_geq:$start,datetime_lt:$end}){
        count
        sum{visits}
      }
    }
  }
}`;

interface ZoneGroup {
  dimensions?: { date?: string };
  sum?: { pageViews?: number; requests?: number; visits?: number };
  uniq?: { uniques?: number };
  count?: number;
}

async function runQuery(options: { apiToken: string; query: string; variables: Record<string, unknown>; fetchImpl?: FetchLike }): Promise<{
  data?: { viewer?: { zones?: Array<{ httpRequests1dGroups?: ZoneGroup[]; httpRequestsAdaptiveGroups?: ZoneGroup[] }> } };
  errors?: Array<{ message?: string }> | null;
}> {
  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${options.apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: options.query, variables: options.variables })
  });
  if (!response.ok) {
    throw new Error(`Cloudflare Analytics returned HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    data?: { viewer?: { zones?: Array<{ httpRequests1dGroups?: ZoneGroup[]; httpRequestsAdaptiveGroups?: ZoneGroup[] }> } };
    errors?: Array<{ message?: string }> | null;
  };
  // A GraphQL error arrives with HTTP 200. Throwing here is what stops a bad
  // token from being recorded as a day of zero traffic.
  if (payload.errors && payload.errors.length > 0) {
    throw new Error(`Cloudflare Analytics error: ${payload.errors.map((e) => e.message).join("; ")}`);
  }
  return payload;
}

function pointsFromGroup(date: string, group: ZoneGroup | undefined): DailyPoint[] {
  const values: Record<(typeof CLOUDFLARE_METRICS)[number], number | undefined> = {
    pageviews: group?.sum?.pageViews,
    unique_visitors: group?.uniq?.uniques,
    requests: group?.sum?.requests
  };
  const points: DailyPoint[] = [];
  for (const metric of CLOUDFLARE_METRICS) {
    const value = values[metric];
    if (typeof value === "number" && Number.isFinite(value)) {
      points.push({ date, metric, value, source: "cloudflare_zone" });
    }
  }
  return points;
}

export async function fetchCloudflareDaily(options: {
  zoneTag: string;
  apiToken: string;
  since: string;
  until: string;
  fetchImpl?: FetchLike;
}): Promise<DailyPoint[]> {
  const payload = await runQuery({
    apiToken: options.apiToken,
    query: QUERY,
    variables: { zoneTag: options.zoneTag, since: options.since, until: options.until },
    fetchImpl: options.fetchImpl
  });

  const zone = payload.data?.viewer?.zones?.[0];
  if (!zone) {
    throw new Error(`Cloudflare Analytics returned no zone for zoneTag ${options.zoneTag}`);
  }

  const points: DailyPoint[] = [];
  for (const group of zone.httpRequests1dGroups ?? []) {
    const date = group.dimensions?.date;
    if (!date) continue;
    points.push(...pointsFromGroup(date, group));
  }

  return points;
}

/**
 * Isolates one hostname's traffic within a zone that several subdomains
 * share (e.g. personality.ryanxu.dev alongside Neon Keep, Courtly, etc. on
 * ryanxu.dev). httpRequestsAdaptiveGroups has no daily dimension, so this
 * runs one query per calendar day in [since, until] instead of one query
 * for the whole range.
 */
export async function fetchCloudflareHostDaily(options: {
  zoneTag: string;
  apiToken: string;
  hostname: string;
  since: string;
  until: string;
  fetchImpl?: FetchLike;
}): Promise<DailyPoint[]> {
  const points: DailyPoint[] = [];
  let cursor = new Date(`${options.since}T00:00:00.000Z`);
  const last = new Date(`${options.until}T00:00:00.000Z`);

  while (cursor.getTime() <= last.getTime()) {
    const date = cursor.toISOString().slice(0, 10);
    const next = new Date(cursor.getTime() + 86_400_000);

    const payload = await runQuery({
      apiToken: options.apiToken,
      query: HOST_QUERY,
      variables: { zoneTag: options.zoneTag, host: options.hostname, start: cursor.toISOString(), end: next.toISOString() },
      fetchImpl: options.fetchImpl
    });

    const zone = payload.data?.viewer?.zones?.[0];
    if (!zone) {
      throw new Error(`Cloudflare Analytics returned no zone for zoneTag ${options.zoneTag}`);
    }
    const group = zone.httpRequestsAdaptiveGroups?.[0];
    if (typeof group?.count === "number" && Number.isFinite(group.count)) {
      points.push({ date, metric: "requests", value: group.count, source: "cloudflare_zone" });
    }
    if (typeof group?.sum?.visits === "number" && Number.isFinite(group.sum.visits)) {
      points.push({ date, metric: "unique_visitors", value: group.sum.visits, source: "cloudflare_zone" });
    }
    cursor = next;
  }

  return points;
}
