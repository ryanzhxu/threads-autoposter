import { describe, expect, it } from "vitest";
import { renderDashboardPage, renderPage } from "../src/views/render.js";
import type { Draft } from "../src/types/domain.js";

function draftFixture(overrides: Partial<Draft> = {}): Draft {
  return {
    id: "d1",
    title: "T",
    prompt: "",
    status: "draft",
    body: "hello",
    hashtags: "mytopic",
    sourceUrl: "",
    audience: "",
    tone: "",
    notes: "",
    generationMode: "manual",
    generationDetail: "",
    lastGeneratedAt: null,
    productId: null,
    linkId: null,
    locale: "",
    approvedAt: null,
    approvedBy: "",
    createdAt: "t",
    updatedAt: "t",
    ...overrides
  };
}

const emptyDashboard = {
  drafts: [],
  schedules: [],
  jobs: [],
  dryRunMode: true,
  isConnected: false,
  needsApproval: [],
  blockedDraftIds: [],
  upcoming: [],
  recent: [],
  defaultTimeZone: "UTC",
  traffic: { products: 1, pageviews7d: 3200, clicks7d: 48, stalestSourceHours: 1, failingSources: 0 }
};

describe("app shell", () => {
  it("names the app Flywheel by default", () => {
    const html = renderPage({ title: "Overview", body: "", active: "/" });
    expect(html).toContain("Flywheel");
    expect(html).not.toContain("Threads Autoposter");
  });

  it("drops the stale pre-launch hero copy", () => {
    const html = renderPage({ title: "Overview", body: "", active: "/" });
    expect(html).not.toContain("before wiring live credentials");
    expect(html).not.toContain("Gemini edition");
  });

  it("primary sidebar has exactly the four cut-down items", () => {
    const html = renderPage({ title: "T", body: "", active: "/" });
    const primarySection = html.split('<div class="nav-secondary">')[0];
    for (const href of ["/", "/scheduled", "/deployed-apps", "/traffic"]) {
      expect(primarySection).toContain(`href="${href}"`);
    }
    expect(primarySection).not.toContain('href="/compose"');
  });

  it("secondary pages link out from a footer row and show a back link", () => {
    const html = renderPage({ title: "Compose", body: "", active: "/compose", showBackLink: true });
    expect(html).toContain('href="/compose"');
    expect(html).toMatch(/back to needs approval/i);
  });

  it("secondary footer nav items remain real links when not the active page", () => {
    const html = renderPage({ title: "T", body: "", active: "/" });
    for (const href of ["/compose", "/settings", "/engagement", "/links"]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it("marks the active nav item", () => {
    expect(renderPage({ title: "T", body: "", active: "/traffic" })).toContain('href="/traffic" class="active"');
  });

  it("escapes a hostile title", () => {
    const html = renderPage({ title: '<script>alert(1)</script>', body: "", active: "/" });
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("overview traffic tiles", () => {
  it("shows the seven-day pageview and click totals", () => {
    const html = renderDashboardPage(emptyDashboard);
    expect(html).toContain("3,200");
    expect(html).toContain("48");
  });

  it("shows no data, never zero, when the pageview total is null", () => {
    const html = renderDashboardPage({ ...emptyDashboard, traffic: { ...emptyDashboard.traffic, pageviews7d: null } });
    expect(html).toContain("No data");
  });

  it("warns when a traffic source is failing", () => {
    const html = renderDashboardPage({ ...emptyDashboard, traffic: { ...emptyDashboard.traffic, failingSources: 2 } });
    expect(html).toMatch(/2 sources? failing/);
  });

  it("stays quiet when every source is healthy", () => {
    expect(renderDashboardPage(emptyDashboard)).not.toMatch(/failing/);
  });
});

describe("needs approval preview card", () => {
  it("needs-approval card shows the full body, not a 180-char snippet", () => {
    const longBody = "x".repeat(300);
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApproval: [draftFixture({ body: longBody })]
    });
    expect(html).toContain(longBody);
  });

  it("shows a single topic tag inline next to the handle, link-blue like a real Threads topic tag, not hashtag chips", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ hashtags: "mytopic" })] });
    expect(html).toContain('<span style="color:#0095f6; font-weight:600;">mytopic</span>');
    expect(html).toContain("›");
    expect(html).not.toContain("Posts to topic:");
  });

  it("warns and does not show a topic tag when hashtags is blank", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ hashtags: "" })] });
    expect(html).toMatch(/topic tag/i);
    expect(html).not.toContain("#0095f6");
    expect(html).not.toContain("›");
  });

  it("shows an N-part thread note using real publish segmentation, not draft.hashtags", () => {
    const longBody = Array.from({ length: 5 }, () => "x".repeat(200)).join("\n\n");
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ body: longBody, hashtags: "mytopic" })] });
    expect(html).toMatch(/part thread/i);
  });

  it("has a Reject action that posts to the existing delete route", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain('action="/drafts/d1/delete"');
  });

  it("renders each draft as its own bordered card, matching the approved mockup's per-post cards", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApproval: [draftFixture({ id: "d1" }), draftFixture({ id: "d2" })]
    });
    const needsApprovalSection = html.slice(html.indexOf("<h2>Needs approval</h2>"), html.indexOf('<section class="grid two"'));
    expect(needsApprovalSection.match(/<article class="card"/g) ?? []).toHaveLength(2);
  });

  it("uses a 40px avatar matching the mockup, not the old 32px placeholder", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain("width:40px; height:40px; border-radius:50%; background:#d9d9d9;");
    expect(html).not.toContain("width:32px");
  });

  it("shows the more-options glyph in the header, matching a real Threads post", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain("⋯");
  });

  it("puts a divider above a horizontal Approve/Edit/Reject row, not a floated action column", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    const divider = html.indexOf("border-top:1px solid var(--line)");
    const approve = html.indexOf(">Approve<");
    const edit = html.indexOf(">Edit<");
    const reject = html.indexOf(">Reject<");
    expect(divider).toBeGreaterThan(-1);
    expect(divider).toBeLessThan(approve);
    expect(approve).toBeLessThan(edit);
    expect(edit).toBeLessThan(reject);
  });

  it("styles Edit as a real button, consistent with Approve and Reject", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain('<a class="button secondary" href="/drafts?draftId=d1">Edit</a>');
  });

  it("styles Reject as a real danger button, not plain text", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain('<button class="danger" type="submit" data-confirm="Reject and delete this draft?">Reject</button>');
  });

  it("shows the real connected Threads handle instead of the placeholder", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      accountHandle: "realuser",
      needsApproval: [draftFixture({ id: "d1" })]
    });
    expect(html).toContain("@realuser");
    expect(html).not.toContain("@yourbrand");
  });

  it("falls back to the placeholder handle when no account is connected yet", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).toContain("@yourbrand");
  });

  it("drops the 'Preview · not yet posted' label entirely, matching a real Threads post header", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ id: "d1" })] });
    expect(html).not.toContain("Preview · not yet posted");
  });

  it("auto-links a bare domain in the body, matching how Threads renders a published post", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApproval: [draftFixture({ body: "Check it out: playorbit.pages.dev/apps/cosmic today" })]
    });
    expect(html).toContain('<a href="https://playorbit.pages.dev/apps/cosmic" target="_blank" rel="noreferrer">playorbit.pages.dev/apps/cosmic</a>');
  });

  it("does not linkify plain decimals or initials", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApproval: [draftFixture({ body: "Rated 4.5 stars, e.g. a great app" })]
    });
    expect(html).not.toMatch(/<a[^>]*>4\.5<\/a>/);
    expect(html).not.toMatch(/<a[^>]*>e\.g\.?<\/a>/);
    expect(html).toContain("Rated 4.5 stars, e.g. a great app");
  });
});
