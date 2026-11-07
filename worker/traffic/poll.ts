import type { Env } from "../types.js";
import { fetchAppEndpointDaily } from "./app-endpoint.js";
import { fetchCloudflareDaily, fetchCloudflareHostDaily, type FetchLike } from "./cloudflare.js";
import type { DailyPoint, TrafficRepository, TrafficSource } from "./repository.js";

const HOUR_MS = 60 * 60 * 1000;

export interface PollSummary {
  polled: number;
  succeeded: number;
  failed: number;
  pointsWritten: number;
}

export interface PollDeps {
  repo: TrafficRepository;
  env: Env;
  now?: Date;
  fetchImpl?: FetchLike;
}

export function shouldPollNow(lastPolledAt: string | null, now: Date): boolean {
  if (!lastPolledAt) return true;
  const last = Date.parse(lastPolledAt);
  // A corrupt timestamp must not wedge a source forever. Poll it; the next
  // success or failure write repairs the value.
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= HOUR_MS;
}

function isoDate(date: Date, dayOffset = 0): string {
  return new Date(date.getTime() + dayOffset * 86400000).toISOString().slice(0, 10);
}

async function fetchForSource(
  source: TrafficSource,
  deps: Required<Pick<PollDeps, "env">> & { now: Date; fetchImpl?: FetchLike }
): Promise<DailyPoint[]> {
  // Always re-fetch today and yesterday. Late data then corrects itself, and a
  // missed run heals on the next one.
  const until = isoDate(deps.now);
  const since = isoDate(deps.now, -1);

  if (source.kind === "cloudflare_zone") {
    const apiToken = deps.env.CF_API_TOKEN;
    if (!apiToken) throw new Error("CF_API_TOKEN is not set on the Worker");
    const zoneTag = source.config.zoneTag;
    if (!zoneTag) throw new Error(`Source ${source.id} has no zoneTag in config_json`);
    // hostname is set when a zone is shared by several subdomains (e.g. ryanxu.dev):
    // it isolates one app's traffic instead of reporting the whole zone's.
    const hostname = source.config.hostname;
    if (hostname) return fetchCloudflareHostDaily({ zoneTag, apiToken, hostname, since, until, fetchImpl: deps.fetchImpl });
    return fetchCloudflareDaily({ zoneTag, apiToken, since, until, fetchImpl: deps.fetchImpl });
  }

  const statsUrl = source.config.statsUrl;
  if (!statsUrl) throw new Error(`Source ${source.id} has no statsUrl in config_json`);
  const tokenVar = source.config.tokenVar ?? "";
  // Per-source app tokens are looked up by name from traffic_sources.config_json
  // ("tokenVar"). A local cast here is the only loose typing this module needs;
  // it keeps Env itself precisely typed for everything else. tokenVar can name
  // any Env field, including a non-string binding (e.g. "DB"), so the runtime
  // typeof guard is load-bearing, not a formality.
  const secrets = deps.env as unknown as Record<string, unknown>;
  const raw = secrets[tokenVar];
  const token = typeof raw === "string" ? raw : "";
  if (!token) throw new Error(`Secret ${tokenVar || "(unnamed)"} is not set on the Worker`);

  // byAttribution is deliberately discarded here. It is parsed and tested in
  // app-endpoint.ts because it is part of the /_marketing/stats contract, but
  // phase 1 has no table to persist it: the `outcomes` table that receives
  // per-link attribution is a phase 3 deliverable. This is the seam phase 3
  // plugs into — do not "clean up" the parsing on the grounds that it is unused.
  const { points } = await fetchAppEndpointDaily({ statsUrl, token, since, fetchImpl: deps.fetchImpl });
  return points;
}

export async function pollAllTrafficSources(deps: PollDeps): Promise<PollSummary> {
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const summary: PollSummary = { polled: 0, succeeded: 0, failed: 0, pointsWritten: 0 };

  for (const source of await deps.repo.listActiveSources()) {
    if (!shouldPollNow(source.lastPolledAt, now)) continue;
    summary.polled += 1;

    // Each source is isolated. One failure must not stop the others, and must
    // never write a zero row, because a zero is indistinguishable from a dead day.
    try {
      const points = await fetchForSource(source, { env: deps.env, now, fetchImpl: deps.fetchImpl });
      summary.pointsWritten += await deps.repo.upsertDaily(source.productId, points);
      await deps.repo.recordSourceSuccess(source.id, nowIso);
      summary.succeeded += 1;
    } catch (error) {
      await deps.repo.recordSourceFailure(source.id, nowIso, String((error as Error)?.message ?? error));
      summary.failed += 1;
    }
  }

  return summary;
}
