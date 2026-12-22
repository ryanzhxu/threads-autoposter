import { describe, expect, it } from "vitest";
import { renderDashboardPage, renderPage, timeCell } from "../src/views/render.js";
import type { Draft, PublishJob } from "../src/types/domain.js";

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
  needsApprovalGroups: [],
  needsApprovalUnassigned: [],
  blockedDraftIds: [],
  approvedAwaitingSchedule: [],
  failedJobsByDraft: new Map(),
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

describe("dashboard tab title", () => {
  it("shows just the brand name in the browser tab, not 'Needs approval • Flywheel'", () => {
    const html = renderDashboardPage(emptyDashboard);
    expect(html).toContain("<title>Flywheel</title>");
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

describe("timeCell", () => {
  // A native `title` attribute shows nothing on a touch device - there's no
  // hover state to trigger it - so the full datetime has to be a real,
  // tappable element (app.js toggles `.is-open`), not just an attribute.
  it("renders the relative label with the full datetime in a tappable/hoverable element, not a bare title attribute", () => {
    const html = timeCell("2025-12-18T20:00:00Z", "UTC");
    expect(html).toContain('<span class="time-label" tabindex="0">');
    expect(html).toContain('<span class="time-tooltip">2025-12-18 20:00 UTC</span>');
    expect(html).not.toMatch(/title="/);
  });
});

describe("recently published list", () => {
  function jobFixture(overrides: Partial<PublishJob> = {}): PublishJob {
    return {
      id: "j1", draftId: "d1", scheduleId: null, contentSnapshot: "", segmentsJson: "[]",
      hashtagsSnapshot: null, mediaUrlSnapshot: null, status: "published", mode: "manual",
      errorMessage: "", providerPostId: "p1", publishedUrl: "", scheduledFor: null,
      startedAt: null, finishedAt: null, createdAt: "2026-12-18T20:00:00Z", updatedAt: "t",
      ...overrides
    };
  }

  it("links to the published post when the job has a publishedUrl", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      recent: [{ job: jobFixture({ publishedUrl: "https://www.threads.net/@me/post/123" }), clicks: null }]
    });
    expect(html).toContain('<a href="https://www.threads.net/@me/post/123" target="_blank" rel="noreferrer">Open post</a>');
  });

  it("shows no post link for a job with no publishedUrl, instead of a dead link", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      recent: [{ job: jobFixture({ publishedUrl: "" }), clicks: null }]
    });
    expect(html).not.toContain("Open post");
  });
});

describe("needs approval preview card", () => {
  it("needs-approval card shows the full body, not a 180-char snippet", () => {
    const longBody = "x".repeat(300);
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ body: longBody })]
    });
    expect(html).toContain(longBody);
  });

  it("shows a single topic tag inline next to the handle, link-blue like a real Threads topic tag, not hashtag chips", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ hashtags: "mytopic" })] });
    expect(html).toContain('<span style="color:#0095f6; font-weight:600;">mytopic</span>');
    expect(html).toContain("›");
    expect(html).not.toContain("Posts to topic:");
  });

  it("warns and does not show a topic tag when hashtags is blank", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ hashtags: "" })] });
    expect(html).toMatch(/topic tag/i);
    expect(html).not.toContain("#0095f6");
    expect(html).not.toContain("›");
  });

  it("shows an N-part thread note using real publish segmentation, not draft.hashtags", () => {
    const longBody = Array.from({ length: 5 }, () => "x".repeat(200)).join("\n\n");
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ body: longBody, hashtags: "mytopic" })] });
    expect(html).toMatch(/part thread/i);
  });

  it("has a Reject action that posts to the existing delete route", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain('action="/drafts/d1/delete"');
  });

  it("renders each draft as its own bordered card, matching the approved mockup's per-post cards", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ id: "d1" }), draftFixture({ id: "d2" })]
    });
    const needsApprovalSection = html.slice(html.indexOf("<h2>Needs approval</h2>"), html.indexOf('<section class="grid three"'));
    expect(needsApprovalSection.match(/<article class="card"/g) ?? []).toHaveLength(2);
  });

  it("uses a 40px avatar matching the mockup, not the old 32px placeholder", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain("width:40px; height:40px; border-radius:50%; background:#d9d9d9;");
    expect(html).not.toContain("width:32px");
  });

  it("shows the more-options glyph in the header, matching a real Threads post", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain("⋯");
  });

  it("puts a divider above a horizontal Approve/Edit/Reject row, not a floated action column", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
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
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain('<a class="button secondary" href="/drafts?draftId=d1">Edit</a>');
  });

  it("styles Reject as a real danger button, not plain text", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain('<button class="danger" type="submit" data-confirm="Reject and delete this draft?">Reject</button>');
  });

  it("shows the real connected Threads handle instead of the placeholder", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      accountHandle: "realuser",
      needsApprovalUnassigned: [draftFixture({ id: "d1" })]
    });
    expect(html).toContain("@realuser");
    expect(html).not.toContain("@yourbrand");
  });

  it("falls back to the placeholder handle when no account is connected yet", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).toContain("@yourbrand");
  });

  it("drops the 'Preview · not yet posted' label entirely, matching a real Threads post header", () => {
    const html = renderDashboardPage({ ...emptyDashboard, needsApprovalUnassigned: [draftFixture({ id: "d1" })] });
    expect(html).not.toContain("Preview · not yet posted");
  });

  it("auto-links a bare domain in the body, matching how Threads renders a published post", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ body: "Check it out: playorbit.pages.dev/apps/cosmic today" })]
    });
    expect(html).toContain('<a href="https://playorbit.pages.dev/apps/cosmic" target="_blank" rel="noreferrer">playorbit.pages.dev/apps/cosmic</a>');
  });

  it("does not linkify plain decimals or initials", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ body: "Rated 4.5 stars, e.g. a great app" })]
    });
    expect(html).not.toMatch(/<a[^>]*>4\.5<\/a>/);
    expect(html).not.toMatch(/<a[^>]*>e\.g\.?<\/a>/);
    expect(html).toContain("Rated 4.5 stars, e.g. a great app");
  });
});

describe("approved, awaiting schedule", () => {
  it("shows the section for an approved draft with no active schedule", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      approvedAwaitingSchedule: [draftFixture({ id: "d1", approvedAt: "2026-01-01T00:00:00.000Z" })]
    });
    expect(html).toContain("Approved — awaiting schedule");
    expect(html).toContain('action="/drafts/d1/publish-now"');
  });

  it("omits the section entirely when there is nothing approved and unscheduled", () => {
    const html = renderDashboardPage(emptyDashboard);
    expect(html).not.toContain("Approved — awaiting schedule");
  });

  it("does not claim 'Nothing waiting. All clear.' while this section has a card in it", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      approvedAwaitingSchedule: [draftFixture({ id: "d1", approvedAt: "2026-01-01T00:00:00.000Z" })]
    });
    expect(html).not.toContain("Nothing waiting. All clear.");
  });
});

describe("failed-publish signal", () => {
  it("shows the last failure's error message on a draft's card", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ id: "d1" })],
      failedJobsByDraft: new Map([["d1", "Threads account is not connected yet."]])
    });
    expect(html).toContain("Last publish attempt failed — Threads account is not connected yet.");
  });

  it("shows no badge for a draft with no publish-job history", () => {
    const html = renderDashboardPage({
      ...emptyDashboard,
      needsApprovalUnassigned: [draftFixture({ id: "d1" })]
    });
    expect(html).not.toContain("Last publish attempt failed");
  });
});
