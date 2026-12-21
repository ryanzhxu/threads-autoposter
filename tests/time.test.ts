import { describe, expect, it } from "vitest";
import { computeNextRun, formatDateTime } from "../src/lib/time.js";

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
