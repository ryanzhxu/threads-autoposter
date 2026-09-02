import { beforeEach, describe, expect, it } from "vitest";
import { LinkRepository, buildDestination, generateShortCode, handleShortLinkRedirect } from "../worker/links.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";

let db: TestD1;
let links: LinkRepository;

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  links = new LinkRepository(db);
});

describe("generateShortCode", () => {
  it("uses the mkt_ prefix and six characters", () => {
    expect(generateShortCode(() => 0.5)).toMatch(/^mkt_[a-z0-9]{6}$/);
  });

  it("produces different codes across many draws", () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateShortCode()));
    expect(codes.size).toBe(500);
  });
});

describe("buildDestination", () => {
  const base = {
    id: "l1", code: "mkt_abc123", productId: "prod_quirky", contentRef: "",
    destinationUrl: "https://quirky.gg/apps/cosmic", utmSource: "threads",
    utmMedium: "social", utmCampaign: "orbit", utmContent: "", createdAt: "t"
  };

  it("appends the UTM parameters and defaults utm_content to the code", () => {
    const url = new URL(buildDestination(base));
    expect(url.searchParams.get("utm_source")).toBe("threads");
    expect(url.searchParams.get("utm_medium")).toBe("social");
    expect(url.searchParams.get("utm_campaign")).toBe("orbit");
    expect(url.searchParams.get("utm_content")).toBe("mkt_abc123");
  });

  it("preserves a query string already on the destination", () => {
    const url = new URL(buildDestination({ ...base, destinationUrl: "https://quirky.gg?ref=x" }));
    expect(url.searchParams.get("ref")).toBe("x");
    expect(url.searchParams.get("utm_source")).toBe("threads");
  });

  it("omits an empty UTM value rather than writing utm_source=", () => {
    const url = new URL(buildDestination({ ...base, utmCampaign: "" }));
    expect(url.searchParams.has("utm_campaign")).toBe(false);
  });
});

describe("LinkRepository", () => {
  const input = {
    productId: "prod_quirky",
    destinationUrl: "https://quirky.gg/apps/cosmic",
    contentRef: "draft:2e3908e3",
    utmSource: "threads",
    utmMedium: "social",
    utmCampaign: "orbit"
  };

  it("creates a link with a generated code and reads it back", async () => {
    const created = await links.createLink(input);
    expect(created.code).toMatch(/^mkt_[a-z0-9]{6}$/);

    const found = await links.getByCode(created.code);
    expect(found?.destinationUrl).toBe(input.destinationUrl);
    expect(found?.contentRef).toBe("draft:2e3908e3");
  });

  it("returns null for an unknown code", async () => {
    expect(await links.getByCode("mkt_zzzzzz")).toBeNull();
  });

  it("records clicks and counts them per link", async () => {
    const link = await links.createLink(input);
    await links.recordClick(link.id, "2026-08-31T10:00:00.000Z", "https://threads.net/", "CA");
    await links.recordClick(link.id, "2026-08-31T11:00:00.000Z", "", "HK");

    const listed = await links.listLinks();
    expect(listed[0].clicks).toBe(2);
  });

  it("counts clicks by code since a date, which is the attribution join", async () => {
    const link = await links.createLink(input);
    await links.recordClick(link.id, "2026-08-20T10:00:00.000Z", "", "CA");
    await links.recordClick(link.id, "2026-08-31T10:00:00.000Z", "", "CA");

    expect(await links.clicksByCode("2026-08-25")).toEqual({ [link.code]: 1 });
  });

  it("reports zero clicks for a link nobody clicked", async () => {
    const link = await links.createLink(input);
    expect((await links.listLinks()).find((l) => l.id === link.id)?.clicks).toBe(0);
  });

  it("rejects a destinationUrl that new URL() cannot parse", async () => {
    await expect(links.createLink({ ...input, destinationUrl: "not a url" })).rejects.toThrow();
  });

  it("rejects a non-http(s) scheme, such as javascript:, even though new URL() parses it", async () => {
    await expect(links.createLink({ ...input, destinationUrl: "javascript:alert(1)" })).rejects.toThrow();
  });

  it("still accepts a valid https URL", async () => {
    const created = await links.createLink(input);
    expect(created.destinationUrl).toBe(input.destinationUrl);
  });
});

describe("handleShortLinkRedirect", () => {
  const input = {
    productId: "prod_quirky",
    destinationUrl: "https://quirky.gg/apps/cosmic",
    utmSource: "threads",
    utmMedium: "social",
    utmCampaign: "orbit"
  };

  it("returns 302 with a Location containing utm_content=<the code> for a known code", async () => {
    const link = await links.createLink(input);
    const response = await handleShortLinkRedirect(link.code, new Request("https://x/r/" + link.code), links);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(`utm_content=${link.code}`);
  });

  it("returns 404 for an unknown code", async () => {
    const response = await handleShortLinkRedirect("mkt_nope99", new Request("https://x/r/mkt_nope99"), links);
    expect(response.status).toBe(404);
  });

  // The design-rule guard: click recording must never break the redirect.
  it("still returns 302 with the correct Location when recordClick rejects", async () => {
    const link = await links.createLink(input);

    class RejectingClickRepo extends LinkRepository {
      async recordClick(): Promise<void> {
        throw new Error("db unavailable");
      }
    }
    const rejecting = new RejectingClickRepo(db);

    const response = await handleShortLinkRedirect(link.code, new Request("https://x/r/" + link.code), rejecting);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(`utm_content=${link.code}`);
  });

  it("returns 500, not an unhandled throw, when the stored destination_url is unusable", async () => {
    // Bypass createLink's validation to simulate a row written before it
    // existed, or inserted by hand.
    await db
      .prepare(
        "INSERT INTO links (id, code, product_id, destination_url, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .bind("l-bad", "mkt_bad001", "prod_quirky", "not a url", "t")
      .run();

    const response = await handleShortLinkRedirect("mkt_bad001", new Request("https://x/r/mkt_bad001"), links);
    expect(response.status).toBe(500);
  });
});
