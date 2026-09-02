import { describe, expect, it } from "vitest";
import {
  APP_METRICS,
  CLOUDFLARE_METRICS,
  MetricOwnershipError,
  assertMetricOwnership,
  ownerOf
} from "../worker/traffic/metrics.js";

describe("metric ownership", () => {
  it("assigns every traffic metric to the Cloudflare tier", () => {
    for (const metric of CLOUDFLARE_METRICS) {
      expect(ownerOf(metric)).toBe("cloudflare_zone");
    }
  });

  it("assigns every product metric to the app-endpoint tier", () => {
    for (const metric of APP_METRICS) {
      expect(ownerOf(metric)).toBe("app_endpoint");
    }
  });

  it("returns null for a metric no tier owns", () => {
    expect(ownerOf("bounce_rate")).toBeNull();
  });

  it("accepts a write from the owning tier", () => {
    expect(() => assertMetricOwnership("pageviews", "cloudflare_zone")).not.toThrow();
    expect(() => assertMetricOwnership("signups", "app_endpoint")).not.toThrow();
  });

  it("rejects an app endpoint reporting a Cloudflare-owned metric", () => {
    expect(() => assertMetricOwnership("unique_visitors", "app_endpoint")).toThrow(MetricOwnershipError);
  });

  it("rejects Cloudflare reporting an app-owned metric", () => {
    expect(() => assertMetricOwnership("signups", "cloudflare_zone")).toThrow(MetricOwnershipError);
  });

  it("rejects an unknown metric from either tier", () => {
    expect(() => assertMetricOwnership("bounce_rate", "cloudflare_zone")).toThrow(MetricOwnershipError);
    expect(() => assertMetricOwnership("bounce_rate", "app_endpoint")).toThrow(MetricOwnershipError);
  });

  it("names the metric and both tiers in the error message", () => {
    expect(() => assertMetricOwnership("signups", "cloudflare_zone")).toThrow(
      /signups.*app_endpoint.*cloudflare_zone/
    );
  });

  it("shares no metric between the two tiers", () => {
    const overlap = CLOUDFLARE_METRICS.filter((m) => (APP_METRICS as readonly string[]).includes(m));
    expect(overlap).toEqual([]);
  });
});
