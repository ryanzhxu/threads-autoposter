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

interface ZoneGroup {
  dimensions?: { date?: string };
  sum?: { pageViews?: number; requests?: number };
  uniq?: { uniques?: number };
}

export async function fetchCloudflareDaily(options: {
  zoneTag: string;
  apiToken: string;
  since: string;
  until: string;
  fetchImpl?: FetchLike;
}): Promise<DailyPoint[]> {
  const doFetch = options.fetchImpl ?? fetch;

  const response = await doFetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { zoneTag: options.zoneTag, since: options.since, until: options.until }
    })
  });

  if (!response.ok) {
    throw new Error(`Cloudflare Analytics returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    data?: { viewer?: { zones?: Array<{ httpRequests1dGroups?: ZoneGroup[] }> } };
    errors?: Array<{ message?: string }> | null;
  };

  // A GraphQL error arrives with HTTP 200. Throwing here is what stops a bad
  // token from being recorded as a day of zero traffic.
  if (payload.errors && payload.errors.length > 0) {
    throw new Error(`Cloudflare Analytics error: ${payload.errors.map((e) => e.message).join("; ")}`);
  }

  const zone = payload.data?.viewer?.zones?.[0];
  if (!zone) {
    throw new Error(`Cloudflare Analytics returned no zone for zoneTag ${options.zoneTag}`);
  }

  const points: DailyPoint[] = [];
  for (const group of zone.httpRequests1dGroups ?? []) {
    const date = group.dimensions?.date;
    if (!date) continue;

    const values: Record<(typeof CLOUDFLARE_METRICS)[number], number | undefined> = {
      pageviews: group.sum?.pageViews,
      unique_visitors: group.uniq?.uniques,
      requests: group.sum?.requests
    };

    for (const metric of CLOUDFLARE_METRICS) {
      const value = values[metric];
      if (typeof value === "number" && Number.isFinite(value)) {
        points.push({ date, metric, value, source: "cloudflare_zone" });
      }
    }
  }

  return points;
}
