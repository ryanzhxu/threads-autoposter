import { describe, expect, it } from "vitest";
import { computeNextRun, formatDateTime, relativeTimeLabel } from "../src/lib/time.js";

describe("computeNextRun", () => {
  it("keeps one-time schedules intact", () => {
    const result = computeNextRun({
      scheduleType: "once",
      runAt: "2026-06-02T18:00:00.000Z",
      timeZone: "America/Vancouver"
    });

    expect(result).toBe("2026-06-02T18:00:00.000Z");
  });

  it("moves weekday schedules to the next weekday", () => {
    const result = computeNextRun({
      scheduleType: "weekdays",
      timeOfDay: "09:00",
      timeZone: "America/Vancouver",
      fromDate: "2026-06-06T17:00:00.000Z"
    });

    expect(result.startsWith("2026-06-08")).toBe(true);
  });
});

describe("formatDateTime", () => {
  it("converts to the real local wall-clock time and appends a real zone abbreviation, not the literal letter z", () => {
    const result = formatDateTime("2025-12-18T20:00:00Z", "America/Vancouver");
    expect(result).toBe("2025-12-18 12:00 PST");
    expect(result).not.toMatch(/\bz$/);
  });

  it("returns 'Not set' for a null or unparseable value instead of throwing", () => {
    expect(formatDateTime(null, "UTC")).toBe("Not set");
    expect(formatDateTime("t", "UTC")).toBe("Not set");
  });
});

describe("relativeTimeLabel", () => {
  it("gives a short relative label for display and the full local datetime for a hover title", () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const { short, full } = relativeTimeLabel(threeHoursAgo, "UTC");
    expect(short).toMatch(/3 hours ago/);
    expect(full).toBe(formatDateTime(threeHoursAgo, "UTC"));
  });

  it("falls back to 'Not set' for both fields on a null or unparseable value", () => {
    expect(relativeTimeLabel(null, "UTC")).toEqual({ short: "Not set", full: "Not set" });
    expect(relativeTimeLabel("t", "UTC")).toEqual({ short: "Not set", full: "Not set" });
  });
});
