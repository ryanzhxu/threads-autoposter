import { describe, expect, it } from "vitest";
import { renderScheduledHistoryPage } from "../src/views/scheduled-history.js";

const base = { drafts: [], schedules: [], jobs: [], defaultTimeZone: "America/Vancouver" };

describe("scheduled & history", () => {
  it("shows both empty states with nothing in either list", () => {
    const html = renderScheduledHistoryPage(base);
    expect(html).toMatch(/no schedules/i);
    expect(html).toMatch(/no jobs|nothing published/i);
  });

  it("is reachable at /scheduled and /schedules and /history are gone", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker();
    expect((await w.get("/scheduled")).status).toBe(200);
    expect((await w.get("/schedules")).status).toBe(404);
    expect((await w.get("/history")).status).toBe(404);
  });
});
