import { describe, expect, it } from "vitest";
import { renderDashboardPage, renderPage } from "../src/views/render.js";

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

  it("links to traffic, products, and links", () => {
    const html = renderPage({ title: "Overview", body: "", active: "/" });
    for (const href of ["/traffic", "/products", "/links", "/drafts", "/schedules", "/history", "/settings"]) {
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
