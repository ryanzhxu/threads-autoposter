import { describe, expect, it, vi } from "vitest";
import { runDailyEngagement } from "../worker/engagement/run.js";

function baseDeps(overrides: Partial<Parameters<typeof runDailyEngagement>[0]> = {}) {
  return {
    settings: { getSettings: vi.fn().mockResolvedValue({ engagementEnabled: true }) } as any,
    repo: { createCandidateIfNew: vi.fn(), listPending: vi.fn().mockResolvedValue([]), markStatus: vi.fn(), markSurfaced: vi.fn() } as any,
    anthropic: { discoverCandidates: vi.fn().mockResolvedValue([]), screenForDigest: vi.fn() } as any,
    resend: { configured: true, sendDigest: vi.fn().mockResolvedValue(undefined) } as any,
    products: { listProducts: vi.fn().mockResolvedValue([{ slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "daily word games" }]) } as any,
    nowIso: "2026-11-10T17:00:00.000Z",
    ...overrides
  };
}

describe("runDailyEngagement guards", () => {
  it("does nothing and makes no API calls when engagementEnabled is false", async () => {
    const deps = baseDeps({ settings: { getSettings: vi.fn().mockResolvedValue({ engagementEnabled: false }) } as any });
    const result = await runDailyEngagement(deps);
    expect(result).toEqual({ ran: false, sent: false, reason: "disabled" });
    expect(deps.anthropic.discoverCandidates).not.toHaveBeenCalled();
  });

  it("does nothing and makes no API calls when Resend is not configured", async () => {
    const deps = baseDeps({ resend: { configured: false, sendDigest: vi.fn() } as any });
    const result = await runDailyEngagement(deps);
    expect(result).toEqual({ ran: false, sent: false, reason: "not_connected" });
    expect(deps.anthropic.discoverCandidates).not.toHaveBeenCalled();
  });
});

describe("runDailyEngagement candidate handling", () => {
  it("records every discovered URL as a candidate before screening any of them", async () => {
    const deps = baseDeps();
    deps.anthropic.discoverCandidates.mockResolvedValue([{ postUrl: "https://www.threads.com/@a/post/1", snippet: "s1" }]);
    deps.repo.createCandidateIfNew.mockResolvedValue({ id: "c1", source: "search", postUrl: "https://www.threads.com/@a/post/1", postTextSnapshot: "s1", status: "new" });
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "search", postUrl: "https://www.threads.com/@a/post/1", postTextSnapshot: "s1", status: "new" }]);
    deps.anthropic.screenForDigest.mockResolvedValue({ interesting: false });

    await runDailyEngagement(deps);

    expect(deps.repo.createCandidateIfNew).toHaveBeenCalledWith(expect.objectContaining({ source: "search", postUrl: "https://www.threads.com/@a/post/1" }));
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c1", "skipped_not_relevant");
  });

  it("returns no_relevant_candidate and sends no email when nothing is interesting", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "search", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.anthropic.screenForDigest.mockResolvedValue({ interesting: false });

    const result = await runDailyEngagement(deps);

    expect(deps.resend.sendDigest).not.toHaveBeenCalled();
    expect(result).toEqual({ ran: true, sent: false, reason: "no_relevant_candidate" });
  });

  it("never passes formfill or LedgerLine into the screening app pool, even if products has rows for them", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.products.listProducts.mockResolvedValue([
      { slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "" },
      { slug: "formfill", name: "formfill", url: "https://formfill.example", positioning: "" },
      { slug: "ledgerline", name: "LedgerLine", url: "https://ledgerline.example", positioning: "" }
    ]);
    deps.anthropic.screenForDigest.mockResolvedValue({ interesting: false });

    await runDailyEngagement(deps);

    const passedApps = deps.anthropic.screenForDigest.mock.calls[0][0].apps;
    expect(passedApps.map((a: { slug: string }) => a.slug)).not.toContain("formfill");
    expect(passedApps.map((a: { slug: string }) => a.slug)).not.toContain("ledgerline");
  });
});

describe("runDailyEngagement sending", () => {
  it("screens every pending candidate and emails every interesting one in a single digest", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([
      { id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" },
      { id: "c2", source: "search", postUrl: "u2", postTextSnapshot: "s2", status: "new" }
    ]);
    deps.anthropic.screenForDigest
      .mockResolvedValueOnce({ interesting: true, summary: "a trivia app built with Claude" })
      .mockResolvedValueOnce({ interesting: false });

    const result = await runDailyEngagement(deps);

    expect(deps.anthropic.screenForDigest).toHaveBeenCalledTimes(2); // unlike the old reply cap, every pending candidate gets screened
    expect(deps.resend.sendDigest).toHaveBeenCalledWith([{ postUrl: "u1", summary: "a trivia app built with Claude" }]);
    expect(deps.repo.markSurfaced).toHaveBeenCalledWith("c1", expect.objectContaining({ summary: "a trivia app built with Claude" }));
    expect(deps.repo.markStatus).toHaveBeenCalledWith("c2", "skipped_not_relevant");
    expect(result).toEqual({ ran: true, sent: true, surfacedCount: 1, surfaced: [{ postUrl: "u1", summary: "a trivia app built with Claude" }] });
  });

  it("includes a drafted reply in the email and the result when the post invites one", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.anthropic.screenForDigest.mockResolvedValue({
      interesting: true,
      summary: "someone asking what you've built with Claude",
      draftReply: "Built Quirky, a word game, with Claude - quirky.gg"
    });

    const result = await runDailyEngagement(deps);

    expect(deps.resend.sendDigest).toHaveBeenCalledWith([
      { postUrl: "u1", summary: "someone asking what you've built with Claude", draftReply: "Built Quirky, a word game, with Claude - quirky.gg" }
    ]);
    expect(result.surfaced).toEqual([
      { postUrl: "u1", summary: "someone asking what you've built with Claude", draftReply: "Built Quirky, a word game, with Claude - quirky.gg" }
    ]);
  });

  it("does not mark anything surfaced when the email send fails, so it is retried next run", async () => {
    const deps = baseDeps();
    deps.repo.listPending.mockResolvedValue([{ id: "c1", source: "manual", postUrl: "u1", postTextSnapshot: "s1", status: "new" }]);
    deps.anthropic.screenForDigest.mockResolvedValue({ interesting: true, summary: "a trivia app built with Claude" });
    deps.resend.sendDigest.mockRejectedValue(new Error("Resend send failed: 500 upstream error"));

    const result = await runDailyEngagement(deps);

    expect(deps.repo.markSurfaced).not.toHaveBeenCalled();
    expect(result).toEqual({ ran: true, sent: false, reason: expect.stringContaining("upstream error") });
  });
});
