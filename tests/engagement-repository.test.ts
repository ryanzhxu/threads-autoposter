import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";
import { D1EngagementRepository } from "../worker/engagement/repository.js";
import type { EngagementCandidate } from "../worker/engagement/repository.js";

function repo() {
  const db = createTestD1();
  applyAllMigrations(db);
  return new D1EngagementRepository(db);
}

describe("D1EngagementRepository", () => {
  it("creates a new candidate and returns it", async () => {
    const r = repo();
    const c = await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" });
    expect(c?.status).toBe("new");
    expect(c?.source).toBe("manual");
  });

  it("returns null for a URL already recorded", async () => {
    const r = repo();
    await r.createCandidateIfNew({ source: "search", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" });
    const again = await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:01.000Z" });
    expect(again).toBeNull();
  });

  it("lists pending candidates with manual before search", async () => {
    const r = repo();
    await r.createCandidateIfNew({ source: "search", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" });
    await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/2", discoveredAt: "2026-11-10T00:00:01.000Z" });
    const pending = await r.listPending();
    expect(pending.map((c) => c.source)).toEqual(["manual", "search"]);
  });

  it("marks a candidate surfaced and it stops being pending", async () => {
    const r = repo();
    const c = (await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" })) as EngagementCandidate;
    await r.markSurfaced(c.id, { summary: "a neat trivia app built with Claude", surfacedAt: "2026-11-10T01:00:00.000Z" });
    expect(await r.listPending()).toHaveLength(0);
    const recent = await r.listRecent(10);
    expect(recent[0].status).toBe("replied");
    expect(recent[0].summary).toBe("a neat trivia app built with Claude");
    expect(recent[0].surfacedAt).toBe("2026-11-10T01:00:00.000Z");
  });

  it("marks a candidate not relevant and it stops being pending", async () => {
    const r = repo();
    const c = (await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" })) as EngagementCandidate;
    await r.markStatus(c.id, "skipped_not_relevant");
    expect(await r.listPending()).toHaveLength(0);
  });

  it("records a run with no surfaced posts and lists it most-recent-first", async () => {
    const r = repo();
    await r.recordRun({ ranAt: "2026-11-14T05:00:00.000Z", outcome: "no_relevant_candidate", surfacedPosts: [] });
    await r.recordRun({ ranAt: "2026-11-15T05:00:00.000Z", outcome: "disabled", surfacedPosts: [] });
    const runs = await r.listRecentRuns(10);
    expect(runs.map((run) => run.outcome)).toEqual(["disabled", "no_relevant_candidate"]);
    expect(runs[0].surfacedPosts).toEqual([]);
  });

  it("records and round-trips the surfaced posts for a sent run", async () => {
    const r = repo();
    await r.recordRun({
      ranAt: "2026-11-15T05:00:00.000Z",
      outcome: "sent",
      surfacedPosts: [{ postUrl: "https://www.threads.com/@a/post/1", summary: "a trivia app built with Claude" }]
    });
    const [run] = await r.listRecentRuns(1);
    expect(run.outcome).toBe("sent");
    expect(run.surfacedPosts).toEqual([{ postUrl: "https://www.threads.com/@a/post/1", summary: "a trivia app built with Claude" }]);
  });
});
