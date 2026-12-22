import { describe, expect, it } from "vitest";
import { renderScheduledHistoryPage } from "../src/views/scheduled-history.js";
import type { PublishJobWithDraft } from "../src/types/domain.js";

const base = { drafts: [], schedules: [], jobs: [], defaultTimeZone: "America/Vancouver" };

function jobFixture(overrides: Partial<PublishJobWithDraft> = {}): PublishJobWithDraft {
  return {
    id: "j1",
    draftId: "d1",
    scheduleId: null,
    contentSnapshot: "",
    segmentsJson: "[]",
    hashtagsSnapshot: null,
    mediaUrlSnapshot: null,
    status: "queued",
    mode: "manual",
    errorMessage: "",
    providerPostId: "",
    publishedUrl: "",
    scheduledFor: null,
    startedAt: null,
    finishedAt: null,
    createdAt: "t",
    updatedAt: "t",
    draftTitle: null,
    ...overrides
  };
}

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

  it("shows the draft title linked for a job, and a fallback for a deleted draft", () => {
    const html = renderScheduledHistoryPage({
      ...base,
      jobs: [
        { ...jobFixture(), id: "j1", draftId: "d1", draftTitle: "My post", status: "published" },
        { ...jobFixture(), id: "j2", draftId: "d2", draftTitle: null, status: "failed" }
      ]
    });
    expect(html).toContain('<a href="/drafts?draftId=d1">My post</a>');
    expect(html).toContain("(deleted draft)");
  });
});
