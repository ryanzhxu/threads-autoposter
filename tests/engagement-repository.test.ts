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

  it("marks a candidate replied and it stops being pending", async () => {
    const r = repo();
    const c = (await r.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: "2026-11-10T00:00:00.000Z" })) as EngagementCandidate;
    await r.markReplied(c.id, { repliedAppSlug: "quirky", replyText: "built Quirky with Claude", providerReplyId: "p1", repliedAt: "2026-11-10T01:00:00.000Z" });
    expect(await r.listPending()).toHaveLength(0);
    expect(await r.hasRepliedToday("2026-11-10")).toBe(true);
    expect(await r.hasRepliedToday("2026-11-11")).toBe(false);
  });
});
