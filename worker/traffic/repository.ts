import type { D1Database } from "../types.js";
import { assertMetricOwnership, type TrafficTier } from "./metrics.js";

export interface Product {
  id: string;
  slug: string;
  name: string;
  url: string;
  status: "active" | "paused" | "archived";
  positioning: string;
  icp: string;
  locales: string;
  assetPath: string;
}

export interface TrafficSource {
  id: string;
  productId: string;
  kind: TrafficTier;
  label: string;
  config: Record<string, string>;
  isActive: boolean;
  lastPolledAt: string | null;
  lastError: string | null;
}

export interface DailyPoint {
  date: string;
  metric: string;
  value: number;
  source: TrafficTier;
}

function mapProduct(row: Record<string, unknown>): Product {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    url: String(row.url),
    status: String(row.status) as Product["status"],
    positioning: String(row.positioning ?? ""),
    icp: String(row.icp ?? ""),
    locales: String(row.locales ?? ""),
    assetPath: String(row.asset_path ?? "")
  };
}

function parseConfig(raw: unknown): Record<string, string> {
  try {
    const parsed = JSON.parse(String(raw ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    // A hand-edited row must not take the whole poll down.
    return {};
  }
}

function mapSource(row: Record<string, unknown>): TrafficSource {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    kind: String(row.kind) as TrafficTier,
    label: String(row.label ?? ""),
    config: parseConfig(row.config_json),
    isActive: Number(row.is_active) === 1,
    lastPolledAt: row.last_polled_at ? String(row.last_polled_at) : null,
    lastError: row.last_error ? String(row.last_error) : null
  };
}

function eachDate(fromDate: string, toDate: string): string[] {
  const dates: string[] = [];
  for (let t = Date.parse(`${fromDate}T00:00:00Z`); t <= Date.parse(`${toDate}T00:00:00Z`); t += 86400000) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

export class TrafficRepository {
  constructor(private readonly db: D1Database) {}

  async listProducts(): Promise<Product[]> {
    const rows = await this.db
      .prepare("SELECT * FROM products ORDER BY status = 'active' DESC, name")
      .all();
    return rows.results.map(mapProduct);
  }

  async getProductBySlug(slug: string): Promise<Product | null> {
    const row = await this.db.prepare("SELECT * FROM products WHERE slug = ?").bind(slug).first();
    return row ? mapProduct(row) : null;
  }

  async listActiveSources(): Promise<TrafficSource[]> {
    const rows = await this.db
      .prepare("SELECT * FROM traffic_sources WHERE is_active = 1 ORDER BY product_id, kind")
      .all();
    return rows.results.map(mapSource);
  }

  async recordSourceSuccess(sourceId: string, at: string): Promise<void> {
    await this.db
      .prepare("UPDATE traffic_sources SET last_polled_at = ?, last_error = NULL, updated_at = ? WHERE id = ?")
      .bind(at, at, sourceId)
      .run();
  }

  // last_polled_at is deliberately not touched. It records the last poll that
  // completed without error, not the last poll that returned data — a poll can
  // succeed with zero points, so the dashboard can say how stale a failing
  // source is, but "ok" with a fresh timestamp does not guarantee fresh data.
  async recordSourceFailure(sourceId: string, at: string, message: string): Promise<void> {
    await this.db
      .prepare("UPDATE traffic_sources SET last_error = ?, updated_at = ? WHERE id = ?")
      .bind(message.slice(0, 500), at, sourceId)
      .run();
  }

  async upsertDaily(productId: string, points: DailyPoint[]): Promise<number> {
    // Validate the whole batch before writing any of it, so a rejected point
    // never leaves a half-applied day behind.
    for (const point of points) {
      assertMetricOwnership(point.metric, point.source);
    }

    const now = new Date().toISOString();
    const statements = points.map((point) =>
      this.db
        .prepare(
          `INSERT INTO traffic_daily (product_id, date, metric, value, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(product_id, date, metric)
           DO UPDATE SET value = excluded.value, source = excluded.source, updated_at = excluded.updated_at`
        )
        .bind(productId, point.date, point.metric, point.value, point.source, now)
    );

    if (statements.length > 0) {
      await this.db.batch(statements);
    }
    return statements.length;
  }

  async listDaily(productId: string, sinceDate: string): Promise<DailyPoint[]> {
    const rows = await this.db
      .prepare(
        "SELECT date, metric, value, source FROM traffic_daily WHERE product_id = ? AND date >= ? ORDER BY date, metric"
      )
      .bind(productId, sinceDate)
      .all();

    return rows.results.map((row) => ({
      date: String(row.date),
      metric: String(row.metric),
      value: Number(row.value),
      source: String(row.source) as TrafficTier
    }));
  }

  // Returns one entry per calendar day from sinceDate to today, with a null
  // value where no row exists. The null is the gap the chart marks; rendering
  // it as zero would make a broken poller look like a dead day.
  async seriesFor(
    productId: string,
    metric: string,
    sinceDate: string
  ): Promise<Array<{ date: string; value: number | null }>> {
    const rows = await this.db
      .prepare(
        "SELECT date, value FROM traffic_daily WHERE product_id = ? AND metric = ? AND date >= ? ORDER BY date"
      )
      .bind(productId, metric, sinceDate)
      .all();

    const byDate = new Map(rows.results.map((row) => [String(row.date), Number(row.value)]));
    const today = new Date().toISOString().slice(0, 10);
    return eachDate(sinceDate, today).map((date) => ({ date, value: byDate.get(date) ?? null }));
  }
}
