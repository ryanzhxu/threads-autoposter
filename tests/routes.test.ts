import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinkRepository } from "../worker/links.js";
import { D1DraftRepository } from "../worker/repositories.js";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { createTestWorker, TEST_ADMIN_KEY, type TestWorker } from "./helpers/worker.js";
import { linkifyBody } from "../src/views/render.js";
import type { Env } from "../worker/types.js";

const GET_PAGE_ROUTES = ["/", "/traffic", "/products", "/links", "/drafts", "/scheduled", "/settings", "/engagement", "/healthz"];

// Every test builds its worker through this wrapper instead of calling
// createTestWorker() directly, so its D1 handle (node:sqlite, in-memory) gets
// closed in afterEach. Harmless today, but this harness will be reused
// heavily across future phases, and "close what you open" is the default
// worth setting now rather than after a handle leak actually matters.
const openWorkers: TestWorker[] = [];
function newWorker(overrides?: Partial<Env>): TestWorker {
  const worker = createTestWorker(overrides);
  openWorkers.push(worker);
  return worker;
}
afterEach(() => {
  while (openWorkers.length > 0) openWorkers.pop()?.db.close();
});

describe("GET page routes", () => {
  for (const path of GET_PAGE_ROUTES) {
    it(`returns 200 for ${path}`, async () => {
      const worker = newWorker();
      const response = await worker.get(path);
      expect(response.status).toBe(200);
    });
  }
});

// The invariant the whole traffic phase protects: a metric that was never
// collected must never look the same as a metric that came back zero. Both
// cases route through the same dashboard stat, so each gets its own worker
// instance to isolate what "no data at all" looks like from what "collected
// a real zero" looks like.
describe("GET / — null is not zero", () => {
  it("shows a real zero when a pageviews row exists with value 0", async () => {
    const worker = newWorker();
    const traffic = new TrafficRepository(worker.db);
    const today = new Date().toISOString().slice(0, 10);
    await traffic.upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 0, source: "cloudflare_zone" }]);

    const html = await (await worker.get("/")).text();
    const stat = /Pageviews, 7 days<\/h2>\s*<p class="stat">([^<]*)<\/p>/.exec(html)?.[1];

    expect(stat).toBe("0");
    expect(html).not.toContain("No data");
  });

  it('shows "No data" when there are no pageviews rows at all', async () => {
    const worker = newWorker();
    // No traffic_daily rows written at all — the seeded product has none.

    const html = await (await worker.get("/")).text();
    const stat = /Pageviews, 7 days<\/h2>\s*<p class="stat">([^<]*)<\/p>/.exec(html)?.[1];

    expect(stat).toBe("No data");
  });
});

describe("POST /products", () => {
  it("returns 302 (not 500) on a duplicate slug, with a flash naming the slug, and keeps exactly one row", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/products", { slug: "quirky", name: "Duplicate Quirky", url: "https://quirky.gg" });

    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    expect(location).toContain("/products?flash=");
    expect(decodeURIComponent(location)).toContain("quirky");

    const rows = await worker.db.prepare("SELECT COUNT(*) AS c FROM products WHERE slug = 'quirky'").first<{ c: number }>();
    expect(rows?.c).toBe(1);
  });

  it("rejects an unparseable url with a flash and inserts no row", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/products", { slug: "newproduct1", name: "New Product", url: "not a url" });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct1")).toBeNull();
  });

  it("rejects a javascript: url with a flash and inserts no row", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/products", { slug: "newproduct2", name: "New Product", url: "javascript:alert(1)" });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct2")).toBeNull();
  });

  it("inserts the row for a valid product", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/products", { slug: "newproduct3", name: "New Product", url: "https://example.com" });

    expect(response.status).toBe(302);
    expect(await new TrafficRepository(worker.db).getProductBySlug("newproduct3")).not.toBeNull();
  });
});

describe("POST /links", () => {
  it("inserts a row for a valid link", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    expect(response.status).toBe(302);
    const links = await new LinkRepository(worker.db).listLinks();
    expect(links).toHaveLength(1);
  });

  it("rejects a javascript: destination with a flash and inserts no row", async () => {
    const worker = newWorker();
    const response = await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "javascript:alert(1)",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("flash=");
    expect(await new LinkRepository(worker.db).listLinks()).toHaveLength(0);
  });
});

describe("GET /r/:code — short-link redirect through app.fetch", () => {
  it("redirects a seeded code with utm_content in the Location", async () => {
    const worker = newWorker();
    const link = await new LinkRepository(worker.db).createLink({
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    const response = await worker.get(`/r/${link.code}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(`utm_content=${link.code}`);
  });

  it("returns 404 for an unknown code", async () => {
    const worker = newWorker();
    const response = await worker.get("/r/mkt_nope99");
    expect(response.status).toBe(404);
  });
});

// The load-bearing guarantee of this whole phase: nothing reachable through
// the worker's HTTP surface may enqueue a publish job. If this ever fails,
// a route somewhere started a publish path that phase 1 was required not to add.
//
// Coverage note: this test exercises every GET page route plus the POST
// scenarios above, but it does NOT call POST /drafts/:id/publish-now. That
// route is the ONE place in worker/app.ts permitted to reach PUBLISH_QUEUE —
// it is the human-approval action, deliberately excluded here on purpose,
// not missed. Any OTHER route reaching the queue is a bug. This test alone
// cannot catch a brand-new route that starts calling enqueueJob(); the
// source-level guard below ("publish queue call-site guard") is what makes
// that a hard failure instead of a silent gap in this route list.
describe("draft-only safety: no route ever reaches the publish queue", () => {
  it("leaves queueSends empty after every GET page route and every POST route this harness exercises", async () => {
    const worker = newWorker();
    const traffic = new TrafficRepository(worker.db);
    const linkRepo = new LinkRepository(worker.db);

    for (const path of GET_PAGE_ROUTES) {
      await worker.get(path);
    }

    await worker.postForm("/products", { slug: "quirky", name: "Dup", url: "https://quirky.gg" });
    await worker.postForm("/products", { slug: "safety-product", name: "Safety Product", url: "https://example.com" });
    await worker.postForm("/products", { slug: "safety-bad-url", name: "Bad", url: "not a url" });
    await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "https://quirky.gg/apps/cosmic",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });
    await worker.postForm("/links", {
      productId: "prod_quirky",
      destinationUrl: "javascript:alert(1)",
      utmSource: "threads",
      utmMedium: "social",
      utmCampaign: "orbit"
    });

    const link = await linkRepo.createLink({ productId: "prod_quirky", destinationUrl: "https://quirky.gg/apps/fire" });
    await worker.get(`/r/${link.code}`);
    await worker.get("/r/mkt_nope99");

    // touch traffic so the dashboard/traffic pages have real rows to render too
    const today = new Date().toISOString().slice(0, 10);
    await traffic.upsertDaily("prod_quirky", [{ date: today, metric: "pageviews", value: 0, source: "cloudflare_zone" }]);
    await worker.get("/");
    await worker.get("/traffic");

    expect(worker.queueSends).toEqual([]);
  });
});

// Route-level coverage (above) can only catch a new publishing path if
// someone remembers to exercise the new route through it. This guard does
// not depend on that: it reads worker/app.ts as text and pins the exact set
// of call sites that can reach the publish queue, so a new caller fails the
// build the moment it is added, not whenever someone thinks to add a test
// for the route that added it.
describe("publish queue call-site guard", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "worker", "app.ts"), "utf8");

  function callSitesOf(pattern: RegExp): Array<{ line: string; n: number }> {
    return source
      .split("\n")
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter((entry) => pattern.test(entry.line));
  }

  it("only the approved call sites can reach the publish queue via enqueueJob", () => {
    const callSites = callSitesOf(/\bthis\.enqueueJob\(/);
    // enqueueJob() is the only path to PUBLISH_QUEUE.send(). Exactly two
    // callers are legitimate today: enqueueDueSchedules() (the scheduler)
    // and the POST /drafts/:id/publish-now route (the human-approval
    // action). If this count changed, a new route now enqueues a publish
    // job. If that caller is legitimate (e.g. a new phase's approval
    // gate), update this expected count deliberately — do not raise it to
    // silence the test without confirming the new call site belongs here.
    expect(
      callSites,
      `expected exactly 2 this.enqueueJob( call sites, found ${callSites.length}:\n${callSites
        .map((s) => `  L${s.n}: ${s.line}`)
        .join("\n")}`
    ).toHaveLength(2);
  });

  it("PUBLISH_QUEUE.send is only ever called from inside enqueueJob", () => {
    const callSites = callSitesOf(/\bPUBLISH_QUEUE\.send\(/);
    // A second direct call site would bypass enqueueJob's single choke
    // point (job creation, then the queue send) entirely, which is exactly
    // the kind of accidental new publish path this guard exists to catch.
    expect(
      callSites,
      `expected exactly 1 PUBLISH_QUEUE.send( call site, found ${callSites.length}:\n${callSites
        .map((s) => `  L${s.n}: ${s.line}`)
        .join("\n")}`
    ).toHaveLength(1);
  });
});

describe("the approval gate", () => {
  it("refuses publish-now for an unapproved draft and queues nothing", async () => {
    const w = newWorker();
    const save = await w.postForm("/drafts/save", { body: "a post that was never approved" });
    expect(save.status).toBe(302);
    const draftId = (await w.db.prepare("SELECT id FROM drafts WHERE body LIKE 'a post that was never%'").first<{ id: string }>())?.id as string;

    const res = await w.postForm(`/drafts/${draftId}/publish-now`, {});
    expect(res.status).toBe(302);
    // Assert the exact flash the app-level gate produces, not a loose /approv/i
    // match — the DB trigger's own raw message ("publish blocked: draft has no
    // approval") also matches that regex, so a loose match would not notice if
    // the publish-now catch block were loosened to swallow any error and this
    // application gate stopped actually running.
    expect(decodeURIComponent(res.headers.get("location") ?? "")).toContain("Approval required before publishing.");
    expect(w.queueSends).toEqual([]);
  });

  it("allows publish-now once approved, then consumes the approval", async () => {
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "an approved post", hashtags: "test" });
    const draftId = (await w.db.prepare("SELECT id FROM drafts WHERE body = 'an approved post'").first<{ id: string }>())?.id as string;

    await w.postForm(`/drafts/${draftId}/approve`, {});
    const res = await w.postForm(`/drafts/${draftId}/publish-now`, {});
    expect(res.status).toBe(302);
    expect(w.queueSends).toHaveLength(1);

    const after = await w.db.prepare("SELECT approved_at FROM drafts WHERE id = ?").bind(draftId).first<{ approved_at: string | null }>();
    expect(after?.approved_at).toBeNull();
  });

  it("refuses a SECOND publish without fresh approval", async () => {
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "publish me twice", hashtags: "test" });
    const draftId = (await w.db.prepare("SELECT id FROM drafts WHERE body = 'publish me twice'").first<{ id: string }>())?.id as string;

    await w.postForm(`/drafts/${draftId}/approve`, {});
    await w.postForm(`/drafts/${draftId}/publish-now`, {});
    expect(w.queueSends).toHaveLength(1);

    const second = await w.postForm(`/drafts/${draftId}/publish-now`, {});
    expect(w.queueSends).toHaveLength(1);
    // Same reasoning as the first negative test: the exact gate flash, not a
    // regex the DB trigger's raw error message could also satisfy.
    expect(decodeURIComponent(second.headers.get("location") ?? "")).toContain("Approval required before publishing.");
  });

  it("rolls back the job row if consumeApproval fails, and never reaches the queue", async () => {
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "consume approval will fail", hashtags: "test" });
    const draftId = (await w.db.prepare("SELECT id FROM drafts WHERE body = 'consume approval will fail'").first<{ id: string }>())?.id as string;
    await w.postForm(`/drafts/${draftId}/approve`, {});

    // Force consumeApproval to fail, simulating a transient D1 write error
    // after the job row has already been created. enqueueJob's compensating
    // delete must remove that row rather than leave a permanently "queued"
    // job nothing will ever process.
    const original = D1DraftRepository.prototype.consumeApproval;
    D1DraftRepository.prototype.consumeApproval = async () => {
      throw new Error("simulated D1 write failure");
    };
    try {
      await expect(w.postForm(`/drafts/${draftId}/publish-now`, {})).rejects.toThrow("simulated D1 write failure");
    } finally {
      D1DraftRepository.prototype.consumeApproval = original;
    }

    const jobRow = await w.db.prepare("SELECT COUNT(*) AS c FROM publish_jobs WHERE draft_id = ?").bind(draftId).first<{ c: number }>();
    expect(jobRow?.c).toBe(0);
    expect(w.queueSends).toEqual([]);
  });
});

describe("the composer", () => {
  it("renders with the product registry and a segment preview area", async () => {
    const w = newWorker();
    const res = await w.get("/compose");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Quirky");
    expect(html).toContain('name="productId"');
    expect(html).toContain('name="body"');
  });

  it("creates a draft, a tracked link, and appends the short URL to the body", async () => {
    const w = newWorker();
    const res = await w.postForm("/compose", {
      productId: "prod_quirky",
      body: "Try the daily puzzle hub.",
      locale: "en",
      createLink: "on"
    });
    expect(res.status).toBe(302);

    const draft = await w.db.prepare("SELECT * FROM drafts WHERE body LIKE 'Try the daily puzzle hub%'").first<Record<string, unknown>>();
    expect(draft).not.toBeNull();
    expect(draft?.product_id).toBe("prod_quirky");
    expect(draft?.link_id).not.toBeNull();
    expect(String(draft?.body)).toMatch(/\/r\/mkt_[a-z0-9]{6}/);
  });

  it("a composed draft starts unapproved", async () => {
    const w = newWorker();
    await w.postForm("/compose", { productId: "prod_quirky", body: "Another post.", locale: "en", createLink: "on" });
    const draft = await w.db.prepare("SELECT approved_at FROM drafts WHERE body LIKE 'Another post%'").first<{ approved_at: string | null }>();
    expect(draft?.approved_at).toBeNull();
  });

  it("skips link creation when the box is unticked", async () => {
    const w = newWorker();
    await w.postForm("/compose", { productId: "prod_quirky", body: "No link on this one.", locale: "en" });
    const draft = await w.db.prepare("SELECT link_id, body FROM drafts WHERE body LIKE 'No link on this one%'").first<{ link_id: string | null; body: string }>();
    expect(draft?.link_id).toBeNull();
    expect(draft?.body).not.toMatch(/\/r\/mkt_/);
  });

  it("rejects an empty body without creating anything", async () => {
    const w = newWorker();
    const before = await w.db.prepare("SELECT COUNT(*) AS n FROM links").first<{ n: number }>();
    const res = await w.postForm("/compose", { productId: "prod_quirky", body: "   ", createLink: "on" });
    expect(res.status).toBe(302);
    expect(decodeURIComponent(res.headers.get("location") ?? "")).toMatch(/body/i);
    const after = await w.db.prepare("SELECT COUNT(*) AS n FROM links").first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("rejects an unknown product without creating a link", async () => {
    const w = newWorker();
    const res = await w.postForm("/compose", { productId: "nope", body: "Text.", createLink: "on" });
    expect(res.status).toBe(302);
    const links = await w.db.prepare("SELECT COUNT(*) AS n FROM links").first<{ n: number }>();
    expect(links?.n).toBe(0);
  });

  it("escapes a hostile product name and never emits a live javascript href", async () => {
    const w = newWorker();
    w.db.exec(`UPDATE products SET name = '<img src=x onerror=alert(1)>', url = 'javascript:alert(1)' WHERE id = 'prod_quirky'`);
    const html = await (await w.get("/compose")).text();
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('href="javascript:');
  });
});

// With no ANTHROPIC_API_KEY, generateDraft always takes the deterministic
// fallback path (no network call), so these assert the route contract
// itself - the dashboard form's redirect, and the JSON contract the promo
// skill relies on - without needing to mock the Anthropic API.
describe("POST /drafts/generate", () => {
  it("redirects to the drafts page for a plain form submission (the dashboard's own form)", async () => {
    const w = newWorker();
    const res = await w.postForm("/drafts/generate", { topic: "A new feature" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^\/drafts\?draftId=/);
  });

  it("returns JSON with draftId, reviewUrl, title, body, and hashtags when asked via Accept: application/json", async () => {
    const w = newWorker();
    const res = await w.postForm(
      "/drafts/generate",
      { topic: "A new feature" },
      { accept: "application/json" }
    );
    expect(res.status).toBe(200);
    const payload = await res.json() as { draftId: string; reviewUrl: string; title: string; body: string; hashtags: string; generationMode: string };
    expect(payload.draftId).toEqual(expect.any(String));
    expect(payload.reviewUrl).toBe(`https://flywheel.test/drafts?draftId=${payload.draftId}`);
    expect(payload.title.length).toBeGreaterThan(0);
    expect(payload.body.length).toBeGreaterThan(0);
    expect(payload.generationMode).toBe("fallback");
  });

  it("lets a caller override the generated hashtags with its own verified tag", async () => {
    const w = newWorker();
    const res = await w.postForm(
      "/drafts/generate",
      { topic: "A new feature", hashtags: "Games" },
      { accept: "application/json" }
    );
    const payload = await res.json() as { hashtags: string };
    expect(payload.hashtags).toBe("#Games");
  });

  it("still matches sourceUrl to a product and attaches a tracking link", async () => {
    const w = newWorker();
    const res = await w.postForm(
      "/drafts/generate",
      { topic: "A new feature", sourceUrl: "https://quirky.gg" },
      { accept: "application/json" }
    );
    const payload = await res.json() as { draftId: string; body: string };
    expect(payload.body).toMatch(/\/r\/mkt_[a-z0-9]{6}/);
    const draft = await w.db.prepare("SELECT product_id, link_id FROM drafts WHERE id = ?").bind(payload.draftId).first<{ product_id: string; link_id: string }>();
    expect(draft?.product_id).toBe("prod_quirky");
    expect(draft?.link_id).not.toBeNull();
  });

  // Live Anthropic behavior observed in production: Claude sometimes wraps
  // its JSON reply in a code fence with a line of commentary before and
  // after it, and sometimes returns hashtags as a JSON array rather than
  // the requested string - either one on its own used to fall through to
  // the JSON.parse catch block and silently produce a "fallback" draft
  // instead of a real one.
  it("parses a real Claude reply even with commentary around the JSON and hashtags returned as an array", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      content: [
        { type: "thinking", thinking: "deciding on an angle" },
        { type: "text", text: 'Sure, here you go:\n```json\n{"title":"No signup, just play","body":"Real generated body text.","hashtags":["#CasualGaming","#NoSignUp"]}\n```\nLet me know if you want another angle.' }
      ]
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    try {
      const w = newWorker({ ANTHROPIC_API_KEY: "test-key" });
      const res = await w.postForm(
        "/drafts/generate",
        { topic: "A new feature" },
        { accept: "application/json" }
      );
      const payload = await res.json() as { title: string; body: string; hashtags: string; generationMode: string };
      expect(payload.generationMode).toBe("anthropic");
      expect(payload.title).toBe("No signup, just play");
      expect(payload.body).toBe("Real generated body text.");
      expect(payload.hashtags).toBe("#CasualGaming #NoSignUp");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// Composing a post sets productId, linkId, and locale on the draft. The
// legacy /drafts editor (POST /drafts/save) only ever sends
// title/prompt/body/hashtags/etc - never those three - so saveDraft must
// leave them alone on an edit rather than wipe them, or editing a composed
// draft there would silently sever the draft->link->clicks join the home
// worklist depends on.
describe("editing through the legacy draft editor preserves composer linkage", () => {
  it("POST /drafts/save with only a changed body keeps productId, linkId, and locale, and still revokes approval", async () => {
    const w = newWorker();
    await w.postForm("/compose", { productId: "prod_quirky", body: "Original composed body.", locale: "yue", createLink: "on" });
    const composed = await w.db.prepare("SELECT * FROM drafts WHERE body LIKE 'Original composed body%'").first<Record<string, unknown>>();
    const draftId = String(composed?.id);
    expect(composed?.product_id).toBe("prod_quirky");
    expect(composed?.link_id).not.toBeNull();
    expect(composed?.locale).toBe("yue");

    // /compose has no hashtags field, so the composed draft has no topic tag
    // yet; give it one through the legacy editor before approving, matching
    // what a real approvable draft now requires. Body is passed through
    // unchanged so this doesn't disturb the composed-body snapshot above.
    await w.postForm("/drafts/save", { id: draftId, body: composed?.body as string, hashtags: "test" });

    await w.postForm(`/drafts/${draftId}/approve`, {});
    const approved = await w.db.prepare("SELECT approved_at FROM drafts WHERE id = ?").bind(draftId).first<{ approved_at: string | null }>();
    expect(approved?.approved_at).not.toBeNull();

    // The legacy editor form: only id and body change hands, exactly like the
    // real /drafts page form.
    await w.postForm("/drafts/save", { id: draftId, body: "Only the body changed now." });

    const after = await w.db.prepare("SELECT * FROM drafts WHERE id = ?").bind(draftId).first<Record<string, unknown>>();
    expect(after?.body).toBe("Only the body changed now.");
    expect(after?.product_id).toBe(composed?.product_id);
    expect(after?.link_id).toBe(composed?.link_id);
    expect(after?.locale).toBe("yue");
    // Editing a draft still revokes its approval - that rule must not weaken.
    expect(after?.approved_at).toBeNull();
  });

  // Reproduces a real gap: a draft already linked to its tracking link (so
  // the old code never re-ran the product match) but saved before project
  // matching set productId, or before its product existed yet - it should
  // self-heal the next time the draft is edited and saved, not require a
  // manual backfill.
  it("POST /drafts/save backfills productId for an already-linked draft that never got one", async () => {
    const w = newWorker();
    w.db.exec(`INSERT INTO links (id, code, product_id, destination_url, created_at)
               VALUES ('l_existing', 'mkt_existing', 'prod_quirky', 'https://quirky.gg', 't')`);
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, source_url, product_id, link_id, created_at, updated_at)
               VALUES ('d_orphan', 'T', 'orphaned draft body', 'test', 'https://quirky.gg/promo', NULL, 'l_existing', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`);

    await w.postForm("/drafts/save", { id: "d_orphan", body: "orphaned draft body", hashtags: "test", sourceUrl: "https://quirky.gg/promo" });

    const after = await w.db.prepare("SELECT product_id, link_id FROM drafts WHERE id = 'd_orphan'").first<{ product_id: string | null; link_id: string }>();
    expect(after?.product_id).toBe("prod_quirky");
    // The pre-existing link is untouched - no second link gets created.
    expect(after?.link_id).toBe("l_existing");
  });
});

describe("POST /engagement/submit", () => {
  it("rejects a non-threads.com/threads.net URL with a friendly flash and creates no candidate row", async () => {
    const w = newWorker();
    const res = await w.postForm("/engagement/submit", { postUrl: "https://example.com/not-a-post" });

    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("/engagement?flash=");
    expect(decodeURIComponent(location)).toContain("doesn't look like a threads.com/threads.net post URL");

    const row = await w.db.prepare("SELECT COUNT(*) AS c FROM engagement_candidates").first<{ c: number }>();
    expect(row?.c).toBe(0);
  });
});

describe("GET /engagement shows run history", () => {
  it("surfaces a row for the run recorded by scheduledEngagement", async () => {
    const w = newWorker();
    // No Resend key exists in this harness, so the run short-circuits with
    // reason "not_connected" - deterministic, no mocking of Anthropic needed.
    const nowIso = "2026-01-15T10:00:00.000Z";
    await w.app.scheduledEngagement(nowIso);

    const html = await (await w.get("/engagement")).text();
    expect(html).toContain(nowIso);
    expect(html).toContain("not_connected");
  });

  it("shows each surfaced post's summary linked to its URL for a sent run", async () => {
    const w = newWorker();
    const surfacedPosts = JSON.stringify([{ postUrl: "https://www.threads.com/@a/post/1", summary: "a trivia app built with Claude" }]);
    await w.db.prepare("INSERT INTO engagement_runs (id, ran_at, outcome, surfaced_posts) VALUES (?, ?, ?, ?)").bind("r1", "2026-01-16T05:00:00.000Z", "sent", surfacedPosts).run();

    const html = await (await w.get("/engagement")).text();
    expect(html).toContain("a trivia app built with Claude");
    expect(html).toContain("https://www.threads.com/@a/post/1");
  });

  it("shows a quiet day with no relevant post found", async () => {
    const w = newWorker();
    await w.db.prepare("INSERT INTO engagement_runs (id, ran_at, outcome, surfaced_posts) VALUES (?, ?, ?, ?)").bind("r1", "2026-01-17T05:00:00.000Z", "no_relevant_candidate", "[]").run();

    const html = await (await w.get("/engagement")).text();
    expect(html).toContain("no_relevant_candidate");
  });
});

describe("maybeRunDailyEngagement", () => {
  // Cloudflare's Workers Free plan caps cron triggers at 5 per ACCOUNT (shared
  // across every Worker, not just this one) - adding a second trigger just for
  // engagement hit that cap in production. Folding the daily check into the
  // existing per-minute cron, gated by a rolling 24h check, avoids needing a
  // second trigger at all - same pattern this file already uses for
  // checkGeoSignals.
  it("runs on the first call and skips a second call within 24h", async () => {
    const w = newWorker();
    await w.app.maybeRunDailyEngagement("2026-01-15T10:00:00.000Z");
    const first = await w.db.prepare("SELECT value FROM app_settings WHERE key='engagementLastRunAt'").first<{ value: string }>();
    expect(first?.value).toBe("2026-01-15T10:00:00.000Z");

    await w.app.maybeRunDailyEngagement("2026-01-15T20:00:00.000Z"); // 10h later, within 24h
    const second = await w.db.prepare("SELECT value FROM app_settings WHERE key='engagementLastRunAt'").first<{ value: string }>();
    expect(second?.value).toBe("2026-01-15T10:00:00.000Z"); // unchanged - second call was a no-op
  });

  it("runs again once at least 24h have passed", async () => {
    const w = newWorker();
    await w.app.maybeRunDailyEngagement("2026-01-15T10:00:00.000Z");
    await w.app.maybeRunDailyEngagement("2026-01-16T11:00:00.000Z"); // 25h later
    const row = await w.db.prepare("SELECT value FROM app_settings WHERE key='engagementLastRunAt'").first<{ value: string }>();
    expect(row?.value).toBe("2026-01-16T11:00:00.000Z");
  });

  // A real production run showed scheduledEngagement can take longer than a
  // minute, so two per-minute cron ticks can both reach this gate before
  // either has written engagementLastRunAt - both saw "no run recorded yet"
  // and both ran, which risks two sends against the 1-reply/day cap. The gate
  // must claim the slot atomically, not read-then-write-later.
  it("lets only one of two overlapping calls for the same tick actually run", async () => {
    const w = newWorker();
    const spy = vi.spyOn(w.app, "scheduledEngagement");
    const nowIso = "2026-01-15T10:00:00.000Z";

    await Promise.all([w.app.maybeRunDailyEngagement(nowIso), w.app.maybeRunDailyEngagement(nowIso)]);

    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("POST /settings preserves engagementEnabled", () => {
  it("does not reset engagementEnabled to false when saving the main settings form", async () => {
    const w = newWorker();
    // Turn engagement on via its own route first.
    await w.postForm("/engagement/toggle", { engagementEnabled: "on" });

    // Saving the unrelated main settings form (no engagementEnabled field at all)
    // must not flip it back off.
    await w.postForm("/settings", { brandName: "New Brand Name" });

    const row = await w.db.prepare("SELECT value FROM app_settings WHERE key = 'engagementEnabled'").first<{ value: string }>();
    expect(row?.value).toBe("true");
  });
});

describe("the home worklist", () => {
  it("lists an unapproved draft with an approve action", async () => {
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "waiting for approval" });
    const html = await (await w.get("/")).text();
    expect(html).toMatch(/needs approval/i);
    expect(html).toContain("/approve");
  });

  it("does not list a draft whose one-shot approval already published as needing approval", async () => {
    // Approval is single-use and gets cleared the moment a schedule fires,
    // so a draft that already published successfully looks identical to a
    // genuinely-pending one by approved_at alone - it must be excluded by
    // its settled publish_jobs row instead, or it would reappear forever.
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "already posted for real", hashtags: "test" });
    const id = (await w.db.prepare("SELECT id FROM drafts WHERE body = 'already posted for real'").first<{ id: string }>())?.id as string;
    await w.postForm(`/drafts/${id}/approve`, {});
    // A trigger requires approval to still be set at insert time (real jobs
    // are created before approval is consumed) - match that ordering, then
    // clear approved_at to simulate consumeApproval() already having run.
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j_done', '${id}', 'already posted for real', '["already posted for real"]', 'published', 'scheduled', 't', 't')`);
    w.db.exec(`UPDATE drafts SET approved_at = NULL WHERE id = '${id}'`);
    const html = await (await w.get("/")).text();
    expect(html).not.toContain("already posted for real");
  });

  it("does not list an approved draft as needing approval", async () => {
    const w = newWorker();
    await w.postForm("/drafts/save", { body: "already approved text", hashtags: "test" });
    const id = (await w.db.prepare("SELECT id FROM drafts WHERE body = 'already approved text'").first<{ id: string }>())?.id as string;
    await w.postForm(`/drafts/${id}/approve`, {});
    const html = await (await w.get("/")).text();
    // An approved draft legitimately reappears on the dashboard in the
    // "Approved — awaiting schedule" section; "needing approval" means it
    // no longer has an Approve action, not that its text is gone entirely.
    expect(html).not.toContain(`action="/drafts/${id}/approve"`);
  });

  it("shows the eighteen campaign drafts as needing approval after migration", async () => {
    const w = newWorker();
    const html = await (await w.get("/")).text();
    expect(html).toMatch(/needs approval/i);
    const row = await w.db.prepare("SELECT COUNT(*) AS n FROM drafts WHERE approved_at IS NULL").first<{ n: number }>();
    expect(row?.n).toBeGreaterThanOrEqual(18);

    // The count query above never touches the HTML, so on its own it cannot
    // catch a needsApproval filter that silently returns []. Assert the
    // campaign drafts' bodies are actually rendered (the card renders the
    // full, untruncated body, not the title), and that the number of
    // approve forms on the page matches the number of unapproved drafts.
    const campaignDrafts = (
      await w.db
        .prepare("SELECT body FROM drafts WHERE approved_at IS NULL AND generation_detail LIKE 'orbit-handoff%' LIMIT 3")
        .all<{ body: string }>()
    ).results;
    expect(campaignDrafts.length).toBeGreaterThan(0);
    for (const draft of campaignDrafts) {
      // The card now auto-links bare domains in the body (matching how
      // Threads renders a published post), so the raw body string no longer
      // appears byte-for-byte - compare against the same linkified form the
      // view actually produces.
      expect(html).toContain(linkifyBody(draft.body));
    }

    const approveFormCount = html.split('/approve"').length - 1;
    expect(approveFormCount).toBe(row?.n);
  });

  it("still renders when nothing needs approval", async () => {
    const w = newWorker();
    w.db.exec("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z'");
    const res = await w.get("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    // These drafts are now approved and unscheduled, so they move to the
    // "Approved — awaiting schedule" section instead of vanishing - the
    // page is no longer in the "all clear" empty state, it has a
    // different thing to ask for instead. What this test actually checks
    // is that nothing still needs approval: no Approve form survives.
    expect(html).not.toContain('/approve"');
  });

  it("keeps the traffic tiles on the page", async () => {
    const w = newWorker();
    const html = await (await w.get("/")).text();
    expect(html).toContain("Pageviews, 7 days");
  });

  it("leads with what needs action, then traffic, then scheduled & history at the bottom", async () => {
    const w = newWorker();
    const html = await (await w.get("/")).text();
    const order = ["Needs approval", "Pageviews, 7 days", "Scheduled next", "Recently published"]
      .map((heading) => html.indexOf(heading));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("groups drafts into an expanded, collapsible section per project", async () => {
    const w = newWorker();
    w.db.exec("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z'");
    await w.postForm("/products", { slug: "proj1", name: "Project One", url: "https://example.com" });
    const product = await new TrafficRepository(w.db).getProductBySlug("proj1");
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, product_id, created_at, updated_at)
               VALUES ('d1', 'T1', 'first draft', 'topic', '${product?.id}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                      ('d2', 'T2', 'second draft', 'topic', '${product?.id}', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')`);
    const html = await (await w.get("/")).text();
    expect(html).toContain("<details open");
    expect(html).toMatch(/<summary[^>]*>Project One <span class="muted">\(2\)<\/span><\/summary>/);
  });

  it("orders project groups by urgency, oldest-waiting project first", async () => {
    const w = newWorker();
    w.db.exec("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z'");
    await w.postForm("/products", { slug: "urgent", name: "Urgent Project", url: "https://example.com/urgent" });
    await w.postForm("/products", { slug: "fresh", name: "Fresh Project", url: "https://example.com/fresh" });
    const urgent = await new TrafficRepository(w.db).getProductBySlug("urgent");
    const fresh = await new TrafficRepository(w.db).getProductBySlug("fresh");
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, product_id, created_at, updated_at)
               VALUES ('d1', 'T1', 'urgent draft', 'topic', '${urgent?.id}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                      ('d2', 'T2', 'fresh draft', 'topic', '${fresh?.id}', '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z')`);
    const html = await (await w.get("/")).text();
    expect(html.indexOf("Urgent Project")).toBeGreaterThan(-1);
    expect(html.indexOf("Urgent Project")).toBeLessThan(html.indexOf("Fresh Project"));
  });

  it("puts drafts with no project in an Unassigned section after the project groups", async () => {
    const w = newWorker();
    w.db.exec("UPDATE drafts SET approved_at = '2026-09-02T00:00:00.000Z'");
    await w.postForm("/products", { slug: "proj1", name: "Project One", url: "https://example.com" });
    const product = await new TrafficRepository(w.db).getProductBySlug("proj1");
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, product_id, created_at, updated_at)
               VALUES ('d1', 'T1', 'assigned draft', 'topic', '${product?.id}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                      ('d2', 'T2', 'orphan draft', 'topic', NULL, '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')`);
    const html = await (await w.get("/")).text();
    expect(html).toMatch(/<summary[^>]*>Unassigned <span class="muted">\(1\)<\/span><\/summary>/);
    expect(html.indexOf("Project One")).toBeLessThan(html.indexOf("Unassigned"));
  });
});


// Until 2026-11-21 every route below was reachable by anyone who knew the
// workers.dev hostname — including the approve form, on a deployment holding
// Threads OAuth with publish scope. These assert the gate from the outside,
// through the real router, rather than trusting admin-gate.test.ts alone.
describe("the admin gate, through the router", () => {
  for (const path of ["/", "/drafts", "/settings", "/scheduled", "/deployed-apps", "/engagement"]) {
    it(`refuses ${path} without a session`, async () => {
      const response = await newWorker().getAnonymous(path);
      expect(response.status).toBe(401);
    });
  }

  it("refuses the approve form without a session", async () => {
    const worker = newWorker();
    const response = await worker.getAnonymous("/drafts/draft_x/approve", { method: "POST" });
    expect(response.status).toBe(401);
  });

  it("still serves the health check, which has no secrets in it", async () => {
    expect((await newWorker().getAnonymous("/healthz")).status).toBe(200);
  });

  it("still serves short links, where the code is the only credential", async () => {
    // Unknown code, so a 404 from the handler is the pass: the point is that
    // the gate did not turn it into a 401.
    const response = await newWorker().getAnonymous("/r/mkt_zzzzzz");
    expect(response.status).not.toBe(401);
  });

  it("lets the key in the query string establish a session", async () => {
    const response = await newWorker().getAnonymous("/?admin_key=" + TEST_ADMIN_KEY);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly");
  });

  it("locks the deployment entirely when ADMIN_KEY is unset", async () => {
    const worker = createTestWorker({ ADMIN_KEY: undefined });
    openWorkers.push(worker);
    expect((await worker.getAnonymous("/")).status).toBe(503);
  });
});
