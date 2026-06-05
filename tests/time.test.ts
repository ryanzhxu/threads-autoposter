import { describe, expect, it } from "vitest";
import { computeNextRun } from "../src/lib/time.js";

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
