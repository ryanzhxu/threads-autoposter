import { describe, expect, it, vi } from "vitest";
import { runDailyEngagement } from "../worker/engagement/run.js";
import { createTestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";
import { D1EngagementRepository } from "../worker/engagement/repository.js";

function baseDeps(overrides: Partial<Parameters<typeof runDailyEngagement>[0]> = {}) {
  return {
    settings: { getSettings: vi.fn().mockResolvedValue({ engagementEnabled: true }), getThreadsConnection: vi.fn().mockResolvedValue({ accessToken: "t" }) } as any,
    repo: { hasRepliedToday: vi.fn().mockResolvedValue(false), createCandidateIfNew: vi.fn(), listPending: vi.fn().mockResolvedValue([]), markResolved: vi.fn(), markStatus: vi.fn(), markReplied: vi.fn() } as any,
    anthropic: { discoverCandidates: vi.fn().mockResolvedValue([]), screenAndDraft: vi.fn() } as any,
    threads: { resolvePostId: vi.fn(), publishReply: vi.fn() } as any,
    products: { listProducts: vi.fn().mockResolvedValue([]) } as any,
    nowIso: "2026-11-10T17:00:00.000Z",
    ...overrides
  };
}

describe("runDailyEngagement guards", () => {
  it("does nothing and makes no API calls when engagementEnabled is false", async () => {
    const deps = baseDeps({ settings: { getSettings: vi.fn().mockResolvedValue({ engagementEnabled: false }), getThreadsConnection: vi.fn() } as any });
    const result = await runDailyEngagement(deps);
    expect(result).toEqual({ ran: false, sent: false, reason: "disabled" });
    expect(deps.anthropic.discoverCandidates).not.toHaveBeenCalled();
  });

  it("does nothing once a reply has already gone out today", async () => {
    const deps = baseDeps();
    deps.repo.hasRepliedToday.mockResolvedValue(true);
    const result = await runDailyEngagement(deps);
    expect(result).toEqual({ ran: false, sent: false, reason: "already_sent_today" });
    expect(deps.anthropic.discoverCandidates).not.toHaveBeenCalled();
  });

  it("does nothing and makes no API calls when there is no Threads connection yet", async () => {
    const deps = baseDeps({ settings: { getSettings: vi.fn().mockResolvedValue({ engagementEnabled: true }), getThreadsConnection: vi.fn().mockResolvedValue(null) } as any });
    const result = await runDailyEngagement(deps);
    expect(result).toEqual({ ran: false, sent: false, reason: "not_connected" });
    expect(deps.anthropic.discoverCandidates).not.toHaveBeenCalled();
  });
});

describe("runDailyEngagement with a real D1EngagementRepository", () => {
  // Every other test above mocks the repo, which is exactly why the
  // hasRepliedToday date-format mismatch (full ISO timestamp vs. 'YYYY-MM-DD')
  // was never caught. This test wires a real D1EngagementRepository so the
  // run<->repo seam is actually exercised.
  it("does not send again once a reply has already gone out today, against a real repository", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const repo = new D1EngagementRepository(db);
    const nowIso = "2026-11-10T17:00:00.000Z";

    const created = await repo.createCandidateIfNew({ source: "manual", postUrl: "https://www.threads.com/@a/post/1", discoveredAt: nowIso });
    await repo.markReplied(created!.id, { repliedAppSlug: "quirky", replyText: "built Quirky with Claude", providerReplyId: "p1", repliedAt: "2026-11-10T01:00:00.000Z" });

    const deps = baseDeps({ repo: repo as any, nowIso });
    const result = await runDailyEngagement(deps);

    expect(result).toEqual({ ran: false, sent: false, reason: "already_sent_today" });
    db.close();
  });
});

describe("runDailyEngagement candidate handling", () => {
  it("records every discovered URL as a candidate before screening any of them", async () => {
    const deps = baseDeps();
    deps.anthropic.discoverCandidates.mockResolvedValue([{ postUrl: "https://www.threads.com/@a/post/1", snippet: "s1" }]);
    deps.repo.createCandidateIfNew.mockResolvedValue({ id: "c1", source: "search", postUrl: "https://www.threads.com/@a/post/1", postTextSnapshot: "s1", status: "new" });
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "search", postUrl: "https://www.threads.com/@a/post/1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("17800000000000000");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: false });

    await runDailyEngagement(deps);

    expect(deps.repo.createCandidateIfNew).toHaveBeenCalledWith(expect.objectContaining({ source: "search", postUrl: "https://www.threads.com/@a/post/1" }));
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant");
  });

  it("never passes formfill or LedgerLine into the screening app pool, even if products has rows for them", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.products.listProducts.mockResolvedValue([
      { slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "" },
      { slug: "formfill", name: "formfill", url: "https://formfill.example", positioning: "" },
      { slug: "ledgerline", name: "LedgerLine", url: "https://ledgerline.example", positioning: "" }
    ]);
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: false });

    await runDailyEngagement(deps);

    const passedApps = deps.anthropic.screenAndDraft.mock.calls[0][0].apps;
    expect(passedApps.map((a: { slug: string }) => a.slug)).not.toContain("formfill");
    expect(passedApps.map((a: { slug: string }) => a.slug)).not.toContain("ledgerline");
  });
});

describe("runDailyEngagement sending", () => {
  it("sends the first relevant candidate and stops", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([
      { id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" },
      { id: "c2", source: "search", postUrl: "u2", postTextSnapshot: "s2", status: "new" }
    ]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValueOnce({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude" });
    deps.threads.publishReply.mockResolvedValue({ postId: "reply-1", permalink: "https://www.threads.com/@heyrxlab/post/reply-1" });

    const result = await runDailyEngagement(deps);

    expect(result).toEqual({ ran: true, sent: true });
    expect(deps.repo.markResolved).toHaveBeenCalledWith("c1", "1");
    expect(deps.repo.markReplied).toHaveBeenCalledWith("c1", expect.objectContaining({ repliedAppSlug: "quirky", providerReplyId: "reply-1" }));
    expect(deps.anthropic.screenAndDraft).toHaveBeenCalledTimes(1); // never reaches c2
  });

  it("records a send failure as blocked_pending_advanced_access, not failed, and stops for the day", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude" });
    deps.threads.publishReply.mockRejectedValue(new Error("Threads API 400 on /me/threads: permission denied"));

    const result = await runDailyEngagement(deps);

    expect(result).toEqual({ ran: true, sent: false, reason: "blocked_pending_advanced_access" });
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "blocked_pending_advanced_access", expect.stringContaining("permission denied"));
  });

  it("propagates a markReplied failure instead of misclassifying a live-sent reply as blocked_pending_advanced_access", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude" });
    deps.threads.publishReply.mockResolvedValue({ postId: "reply-1", permalink: "https://www.threads.com/@heyrxlab/post/reply-1" });
    deps.repo.markReplied.mockRejectedValue(new Error("D1 write failed"));

    await expect(runDailyEngagement(deps)).rejects.toThrow("D1 write failed");
    expect(deps.repo.markStatus).not.toHaveBeenCalledWith("c1", "blocked_pending_advanced_access", expect.anything());
  });
});

describe("runDailyEngagement reply-text validation", () => {
  it("never publishes a reply that mentions formfill or ledgerline, even if the chosen slug and app-name check pass", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude, kind of like formfill but for games" });

    const result = await runDailyEngagement(deps);

    expect(deps.threads.publishReply).not.toHaveBeenCalled();
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant", expect.any(String));
    expect(result).toEqual({ ran: true, sent: false, reason: "no_relevant_candidate" });
  });

  it("never publishes a reply that does not even mention the app it claims to be about", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built a cool game with Claude, check it out" });

    const result = await runDailyEngagement(deps);

    expect(deps.threads.publishReply).not.toHaveBeenCalled();
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant", expect.any(String));
    expect(result).toEqual({ ran: true, sent: false, reason: "no_relevant_candidate" });
  });

  it("never publishes a reply that contains a link", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude, try it at https://quirky.gg" });

    await runDailyEngagement(deps);

    expect(deps.threads.publishReply).not.toHaveBeenCalled();
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant", expect.any(String));
  });

  it("never publishes a reply over the length cap", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.threads.resolvePostId.mockResolvedValue("1");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: `built Quirky with Claude. ${"x".repeat(450)}` });

    await runDailyEngagement(deps);

    expect(deps.threads.publishReply).not.toHaveBeenCalled();
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant", expect.any(String));
  });
});

describe("runDailyEngagement resolvePostId failure handling", () => {
  it("marks a candidate failed and continues to the next one when resolvePostId throws, instead of aborting the whole run", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([
      { id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" },
      { id: "c2", source: "manual", postUrl: "u2", postTextSnapshot: "s2", status: "new" }
    ]);
    deps.threads.resolvePostId.mockRejectedValueOnce(new Error("Threads app configuration is incomplete")).mockResolvedValueOnce("2");
    deps.anthropic.screenAndDraft.mockResolvedValue({ relevant: true, appSlug: "quirky", replyText: "built Quirky with Claude" });
    deps.threads.publishReply.mockResolvedValue({ postId: "reply-1", permalink: "https://www.threads.com/@heyrxlab/post/reply-1" });

    const result = await runDailyEngagement(deps);

    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "failed", "Threads app configuration is incomplete");
    expect(deps.repo.markResolved).toHaveBeenCalledWith("c2", "2");
    expect(result).toEqual({ ran: true, sent: true });
  });
});
