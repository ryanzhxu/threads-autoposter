# Threads "built with Claude" reply engagement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pipeline that discovers Threads posts asking "what's the most interesting thing you've built with Claude," drafts a truthful one-app reply via Claude, and auto-publishes it once a day — architected so it runs for real today (logging a distinct blocked status) and starts actually sending the moment Meta grants Advanced Access, with zero code change at that point.

**Architecture:** A new `worker/engagement/` module pairs a D1 candidate-tracking repository with an Anthropic Messages API client (one call with the `web_search` server tool for discovery, one plain call per candidate for relevance-screening + drafting). A small orchestration function ties that to two new `WorkerThreadsClient` methods (oEmbed URL→ID resolution, reply publish) and runs once a day off a second Cron Trigger. A new page exposes the enable switch, recent run history, and manual URL submission.

**Tech Stack:** TypeScript, Cloudflare Workers + D1, Vitest, raw `fetch` against Meta's Threads Graph API and Anthropic's Messages API (no new SDK — matches this repo's existing Gemini integration style).

**Spec:** `docs/superpowers/specs/2026-11-10-threads-claude-reply-engagement-design.md`

## Global Constraints

- Approved app pool only: Quirky, MapleBenefits, Vancouver Bus Map, Courtly, Neon Keep, Personality. `formfill` and `LedgerLine` must never be named in a reply.
- Send cap is **1 reply/day** — a cap on sends, not on how many candidates get screened.
- No human-approval step before sending (explicit, risk-aware decision already made).
- Discovery uses only Anthropic's server-side `web_search` tool — no third-party search provider.
- No `threads_keyword_search` application. Advanced Access for `threads_content_publish`/`threads_manage_replies` is still required to actually send and is being applied for outside this repo; every send attempt before that is caught and recorded as `blocked_pending_advanced_access`, never silently dropped and never a generic `failed`.
- Drafting/screening goes through a new `ANTHROPIC_API_KEY`, not the existing `GEMINI_API_KEY` path, which stays untouched.
- Manual candidate submissions always take priority over search-discovered ones for the same day's send.

## Review Focus

- A post that isn't really asking about Claude-built projects passes screening and gets a reply anyway — the design's #1 anti-goal. Test owned by Task 4 (screening client) and Task 5 (orchestration only sends when `relevant === true`).
- The same post URL gets replied to twice (discovered twice, or resubmitted). Test owned by Task 2 (unique index / dedup at insert) and Task 5 (dedup at selection).
- `formfill` or `LedgerLine` gets named because the app pool handed to Claude wasn't actually the restricted allow-list. Test owned by Task 5 (explicit slug allow-list, not "every row in `products`").
- `engagementEnabled = false` (or no Threads connection) still burns an Anthropic call or attempts a send. Test owned by Task 5 (short-circuit before any API call).
- A send that fails for an ordinary reason (network blip, rate limit) gets permanently mis-recorded as `blocked_pending_advanced_access`, masking a real bug once Advanced Access is actually live. Test owned by Task 5 (the fallback classification and its documented limits).

---

### Task 1: Migration — candidate table and the three missing products

**Files:**
- Create: `migrations/0011_engagement.sql`
- Modify: `tests/migrations.test.ts`

**Interfaces:**
- Produces: table `engagement_candidates(id, source, post_url, resolved_post_id, post_text_snapshot, discovered_at, status, replied_app_slug, reply_text, provider_reply_id, replied_at, error_message)`, columns and `CHECK` values exactly as named in the design doc's Data model section. A unique index on `post_url`. Three new rows in `products` for slugs `vancouverbusmap`, `courtly`, `neonkeep`.

- [ ] **Step 1: Look up the real values for the three missing products**

Read `~/Developer/rxlab/public/index.html` to get the real `url` and a one-line `positioning` for Vancouver Bus Map, Courtly, and Neon Keep (the same source the builder-check review already confirmed is reachable). Do not invent placeholder URLs — these seed rows are read by the drafting prompt in Task 4/5 and a fabricated URL would end up in a published reply.

- [ ] **Step 2: Write the migration file**

```sql
-- Threads "built with Claude" reply engagement: candidate tracking, plus
-- the three rxlab products this feature can promote that are not seeded yet.
-- Apply remote: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0011_engagement.sql)"
-- Apply local:  npx wrangler d1 execute threads-autoposter --local --file=migrations/0011_engagement.sql

CREATE TABLE IF NOT EXISTS engagement_candidates (
  id                 TEXT PRIMARY KEY,
  source             TEXT NOT NULL CHECK (source IN ('search','manual')),
  post_url           TEXT NOT NULL,
  resolved_post_id   TEXT NOT NULL DEFAULT '',
  post_text_snapshot TEXT NOT NULL DEFAULT '',
  discovered_at      TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new','skipped_not_relevant','skipped_duplicate','blocked_pending_advanced_access','replied','failed')),
  replied_app_slug   TEXT NOT NULL DEFAULT '',
  reply_text         TEXT NOT NULL DEFAULT '',
  provider_reply_id  TEXT NOT NULL DEFAULT '',
  replied_at         TEXT,
  error_message      TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_engagement_candidates_url ON engagement_candidates(post_url);
CREATE INDEX IF NOT EXISTS idx_engagement_candidates_status ON engagement_candidates(status, discovered_at DESC);

-- Fill in real url/positioning from ~/Developer/rxlab/public/index.html (Step 1).
INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_vancouverbusmap', 'vancouverbusmap', 'Vancouver Bus Map', '<REAL_URL>', 'active', '<REAL_POSITIONING>', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'vancouverbusmap');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_courtly', 'courtly', 'Courtly', '<REAL_URL>', 'active', '<REAL_POSITIONING>', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'courtly');

INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
SELECT 'prod_neonkeep', 'neonkeep', 'Neon Keep', '<REAL_URL>', 'active', '<REAL_POSITIONING>', '', '', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM products WHERE slug = 'neonkeep');
```

Replace every `<REAL_URL>`/`<REAL_POSITIONING>` with Step 1's findings before saving.

- [ ] **Step 3: Add migration tests**

```ts
it("creates the engagement_candidates table", async () => {
  const db = createTestD1();
  applyAllMigrations(db);
  const row = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='engagement_candidates'").first<{ name: string }>();
  expect(row?.name).toBe("engagement_candidates");
});

it("enforces one row per post_url", async () => {
  const db = createTestD1();
  applyAllMigrations(db);
  const insert = "INSERT INTO engagement_candidates (id, source, post_url, discovered_at) VALUES (?, ?, ?, ?)";
  await db.prepare(insert).bind("c1", "search", "https://www.threads.com/@a/post/1", "t").run();
  await expect(
    db.prepare(insert).bind("c2", "manual", "https://www.threads.com/@a/post/1", "t").run()
  ).rejects.toThrow();
});

it("seeds vancouverbusmap, courtly, and neonkeep", async () => {
  const db = createTestD1();
  applyAllMigrations(db);
  for (const slug of ["vancouverbusmap", "courtly", "neonkeep"]) {
    const row = await db.prepare("SELECT status FROM products WHERE slug = ?").bind(slug).first<{ status: string }>();
    expect(row?.status).toBe("active");
  }
});

it("re-running 0011 is safe", () => {
  const db = createTestD1();
  applyAllMigrations(db);
  expect(() => applyAllMigrations(db)).not.toThrow();
});
```

- [ ] **Step 4: Run the migration tests**

Run: `npx vitest run tests/migrations.test.ts`
Expected: all four new tests PASS, existing migration tests still PASS.

- [ ] **Step 5: Commit**

```bash
git add migrations/0011_engagement.sql tests/migrations.test.ts
git commit -m "feat: add engagement_candidates table and seed the missing rxlab products"
```

---

### Task 2: Domain types, D1EngagementRepository, and the `engagementEnabled` flag

**Files:**
- Modify: `src/types/domain.ts`
- Create: `worker/engagement/repository.ts`
- Modify: `worker/repositories.ts` (`DEFAULT_SETTINGS`, `D1SettingsRepository.getSettings`/`saveSettings`)
- Test: `tests/engagement-repository.test.ts`

**Interfaces:**
- Consumes: `D1Database` from `worker/types.js` (same interface every other repository in this repo uses).
- Produces (for Tasks 5 and 7):
  ```ts
  export type EngagementCandidateStatus = "new" | "skipped_not_relevant" | "skipped_duplicate" | "blocked_pending_advanced_access" | "replied" | "failed";
  export interface EngagementCandidate {
    id: string; source: "search" | "manual"; postUrl: string; resolvedPostId: string;
    postTextSnapshot: string; discoveredAt: string; status: EngagementCandidateStatus;
    repliedAppSlug: string; replyText: string; providerReplyId: string;
    repliedAt: string | null; errorMessage: string;
  }
  export class D1EngagementRepository {
    constructor(db: D1Database);
    createCandidateIfNew(input: { source: "search" | "manual"; postUrl: string; postTextSnapshot?: string; discoveredAt: string }): Promise<EngagementCandidate | null>; // null means post_url already existed
    listPending(): Promise<EngagementCandidate[]>; // status='new', manual rows before search rows, then discovered_at ASC within each group
    markResolved(id: string, resolvedPostId: string): Promise<void>;
    markStatus(id: string, status: EngagementCandidateStatus, errorMessage?: string): Promise<void>;
    markReplied(id: string, input: { repliedAppSlug: string; replyText: string; providerReplyId: string; repliedAt: string }): Promise<void>;
    listRecent(limit: number): Promise<EngagementCandidate[]>; // all statuses, discovered_at DESC
    hasRepliedToday(dateIso: string): Promise<boolean>; // true if any row has status='replied' and date(replied_at) = dateIso (dateIso is 'YYYY-MM-DD')
  }
  ```
  `AppSettings` (in `src/types/domain.ts`) gains `engagementEnabled: boolean`.

- [ ] **Step 1: Write the failing repository tests**

```ts
import { describe, expect, it } from "vitest";
import { createTestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./helpers/migrations.js";
import { D1EngagementRepository } from "../worker/engagement/repository.js";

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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/engagement-repository.test.ts`
Expected: FAIL — `../worker/engagement/repository.js` does not exist yet.

- [ ] **Step 3: Add `engagementEnabled` to `AppSettings`, then implement `D1EngagementRepository`**

In `src/types/domain.ts`, add `engagementEnabled: boolean;` to the `AppSettings` interface, next to `dryRunMode`.

In `worker/repositories.ts`: add `engagementEnabled: true` to `DEFAULT_SETTINGS`; in `D1SettingsRepository.getSettings()`, special-case `row.key === "engagementEnabled"` the same way `dryRunMode` is special-cased (`settings.engagementEnabled = row.value === "true"`); `saveSettings` already serializes every `AppSettings` key generically via `Object.entries`, so no change is needed there beyond the explicit `dryRunMode`-style string coercion already present for booleans — follow that existing pattern for `engagementEnabled` too (`{...input, dryRunMode: ..., engagementEnabled: input.engagementEnabled ? "true" : "false"}`).

Implement `worker/engagement/repository.ts` per the Interfaces block above. `createCandidateIfNew` inserts and, on the unique-index conflict, returns `null` (same try/catch-on-insert pattern `LinkRepository.createLink` already uses for its own unique code column — look at `worker/links.ts` for that exact shape). `listPending` orders by `CASE WHEN source='manual' THEN 0 ELSE 1 END, discovered_at ASC`. `hasRepliedToday` compares `date(replied_at) = ?` bound to the `YYYY-MM-DD` input.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/engagement-repository.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/domain.ts worker/repositories.ts worker/engagement/repository.ts tests/engagement-repository.test.ts
git commit -m "feat: add D1EngagementRepository and the engagementEnabled setting"
```

---

### Task 3: Threads client — oEmbed resolution and reply publish

**Files:**
- Modify: `worker/threads.ts`
- Modify: `worker/types.ts` (no field needed — `THREADS_APP_ID`/`THREADS_APP_SECRET` already exist on `Env`)
- Test: `tests/threads-engagement.test.ts`

**Interfaces:**
- Consumes: existing `Env`, existing private `publishContainer(accessToken, containerId)` helper already on `WorkerThreadsClient`.
- Produces (for Task 5):
  ```ts
  class WorkerThreadsClient {
    resolvePostId(postUrl: string): Promise<string | null>; // null = post gone/private; throws on a real transport/config error
    publishReply(accessToken: string, replyToId: string, text: string): Promise<{ postId: string; permalink: string }>;
  }
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { WorkerThreadsClient } from "../worker/threads.js";
import type { Env } from "../worker/types.js";

const env = { THREADS_API_BASE_URL: "https://graph.test", THREADS_APP_ID: "app1", THREADS_APP_SECRET: "secret1" } as Env;

describe("resolvePostId", () => {
  it("returns the numeric post id for a public URL", async () => {
    const calls: string[] = [];
    const fetcher = async (input: URL | RequestInfo) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ id: "17900000000000000" }), { status: 200 });
    };
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    const id = await client.resolvePostId("https://www.threads.com/@a/post/ABC123");
    expect(id).toBe("17900000000000000");
    expect(calls[0]).toContain("TH%7Capp1%7Csecret1".replace(/%7C/g, "|")); // app token present on the call
  });

  it("returns null when the post is gone or private", async () => {
    const fetcher = async () => new Response(JSON.stringify({ error: { message: "not found" } }), { status: 400 });
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    expect(await client.resolvePostId("https://www.threads.com/@a/post/GONE")).toBeNull();
  });
});

describe("publishReply", () => {
  it("creates a TEXT container with reply_to_id and publishes it", async () => {
    const bodies: string[] = [];
    const fetcher = async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/me/threads")) { bodies.push(String(init?.body)); return new Response(JSON.stringify({ id: "container-1" }), { status: 200 }); }
      if (url.endsWith("/me/threads_publish")) return new Response(JSON.stringify({ id: "reply-1" }), { status: 200 });
      return new Response(JSON.stringify({ id: "reply-1", permalink: "https://www.threads.com/@heyrxlab/post/reply-1" }), { status: 200 });
    };
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    const result = await client.publishReply("token1", "17800000000000000", "built Quirky with Claude");
    expect(result.postId).toBe("reply-1");
    expect(bodies[0]).toContain("reply_to_id=17800000000000000");
    expect(bodies[0]).toContain("media_type=TEXT");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/threads-engagement.test.ts`
Expected: FAIL — neither method exists yet.

- [ ] **Step 3: Implement both methods in `worker/threads.ts`**

Add a private `appToken(): string` returning `` `TH|${this.env.THREADS_APP_ID}|${this.env.THREADS_APP_SECRET}` `` (throw the same "Threads app configuration is incomplete" error `buildAuthUrl` already throws if either is missing).

`resolvePostId`: GET Meta's oEmbed endpoint with the post URL and `access_token` set to `appToken()`. **Verify the exact endpoint path and query-param name against Meta's current Threads oEmbed docs at implementation time** — research this session found the shorthand app-token form and that the response does not include a timestamp, but did not pin the literal path. Parse the numeric id out of the response (oEmbed responses carry it in the `author_url`/embed html or a dedicated id field — confirm against the live docs). Return `null` on any non-OK response; throw via the existing `providerError` helper only for a genuinely malformed success response (no id at all).

`publishReply`: build one `URLSearchParams` with `media_type: "TEXT"`, `text`, `reply_to_id: replyToId`, `access_token: accessToken`; POST to `/me/threads`; reuse the existing private `publishContainer` method for the second call (do not duplicate its retry logic); then fetch the permalink the same way `publishThread`'s tail does. This method does not touch `publishThread` at all — it is new, parallel code, since reply chains to a stranger's post are not a self-chain.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/threads-engagement.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/threads.ts tests/threads-engagement.test.ts
git commit -m "feat: add oEmbed post resolution and reply publishing to the Threads client"
```

---

### Task 4: Anthropic engagement client — discovery and screen-and-draft

**Files:**
- Create: `worker/engagement/anthropic.ts`
- Modify: `worker/types.ts` (`Env` gains `ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string;`)
- Modify: `wrangler.jsonc` (no new var needed beyond what Task 7 documents — the key itself is a `wrangler secret put`, not a plaintext var)
- Test: `tests/engagement-anthropic.test.ts`

**Interfaces:**
- Consumes: `Env.ANTHROPIC_API_KEY`, `Env.ANTHROPIC_MODEL` (optional override, default a current Claude model).
- Produces (for Task 5):
  ```ts
  export interface DiscoveredCandidate { postUrl: string; snippet: string; }
  export interface ScreenAndDraftResult { relevant: boolean; appSlug?: string; replyText?: string; }
  export class AnthropicEngagementClient {
    constructor(env: Env, fetcher?: typeof fetch);
    discoverCandidates(): Promise<DiscoveredCandidate[]>; // [] on any parse/API failure — never throws for a bad response body
    screenAndDraft(input: { postText: string; apps: Array<{ slug: string; name: string; url: string; positioning: string }> }): Promise<ScreenAndDraftResult>; // { relevant: false } on any parse/API failure
  }
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { AnthropicEngagementClient } from "../worker/engagement/anthropic.js";
import type { Env } from "../worker/types.js";

const env = { ANTHROPIC_API_KEY: "key1" } as Env;
const apps = [{ slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "daily word games" }];

describe("discoverCandidates", () => {
  it("parses the JSON list Claude returns in its final text block", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '```json\n[{"postUrl":"https://www.threads.com/@a/post/1","snippet":"what have you built with Claude?"}]\n```' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([{ postUrl: "https://www.threads.com/@a/post/1", snippet: "what have you built with Claude?" }]);
  });

  it("returns an empty list rather than throwing on a malformed response", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([]);
  });
});

describe("screenAndDraft", () => {
  it("drafts a reply naming one app when the post is relevant", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"relevant":true,"appSlug":"quirky","replyText":"built Quirky, a daily word game, with Claude"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenAndDraft({ postText: "what's the coolest thing you built with Claude?", apps });
    expect(result).toEqual({ relevant: true, appSlug: "quirky", replyText: "built Quirky, a daily word game, with Claude" });
  });

  it("treats a malformed response as not relevant rather than throwing", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenAndDraft({ postText: "x", apps })).toEqual({ relevant: false });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/engagement-anthropic.test.ts`
Expected: FAIL — the module does not exist yet.

- [ ] **Step 3: Add the new `Env` fields, then implement `AnthropicEngagementClient`**

In `worker/types.ts`, add `ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string;` to `Env`, next to the `GEMINI_*` fields.

Implement both methods as single `POST https://api.anthropic.com/v1/messages` calls (headers `x-api-key`, `anthropic-version`, `content-type: application/json`), following the same "ask for JSON, parse the text block, fall back safely on any parse error" shape `generateDraft`/`fallbackDraft` already use in `worker/app.ts` — but the safe fallback here is `[]` / `{relevant:false}`, not a placeholder post, since a bad draft must never become a bad reply (Review Focus item 1).

`discoverCandidates` sends `tools: [{ type: "web_search_20260318", name: "web_search" }]` and a prompt instructing Claude to search specifically for Threads posts (threads.net/threads.com) asking what the responder has built *with Claude* — not generic AI-building posts — and to return a JSON array of `{postUrl, snippet}` in its final answer. Exact prompt wording is left to this step's author; the test above pins the exact parsing contract.

`screenAndDraft` sends no tools, just the candidate's `postText` and the `apps` pool, instructing Claude to return `{relevant: boolean, appSlug?, replyText?}`. `relevant` must fold in two separate judgments the design doc calls out: (1) "is this genuinely asking about something built with Claude" and (2) does the post read as stale/dead — heavy unrelated reply-chain drift, clearly resolved/moved-on conversation — since there is currently no reliable post timestamp available (see the design doc's Constraints on why: reading a stranger's real timestamp needs the same Advanced Access this whole feature is waiting on). Either judgment failing means `relevant: false`. Only when both pass does it draft one short, truthful, first-person reply naming exactly one `slug` from the supplied pool. The pool passed in is never more than the caller provides — this method does not know about `formfill`/`LedgerLine` at all (Review Focus item 3 is enforced by what Task 5 passes in, not by anything in this client).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/engagement-anthropic.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/engagement/anthropic.ts worker/types.ts tests/engagement-anthropic.test.ts
git commit -m "feat: add the Anthropic discovery and screen-and-draft client"
```

---

### Task 5: Orchestration — `runDailyEngagement`

**Files:**
- Create: `worker/engagement/run.ts`
- Test: `tests/engagement-run.test.ts`

**Interfaces:**
- Consumes: `D1EngagementRepository` (Task 2), `WorkerThreadsClient.resolvePostId`/`publishReply` (Task 3), `AnthropicEngagementClient.discoverCandidates`/`screenAndDraft` (Task 4), `AsyncSettingsRepository.getSettings`/`getThreadsConnection` (existing), `TrafficRepository.listProducts` (existing, for app positioning/url).
- Produces:
  ```ts
  export const ENGAGEMENT_APP_SLUGS = ["quirky", "maplebenefits", "vancouverbusmap", "courtly", "neonkeep", "personality"] as const;

  export interface EngagementRunResult { ran: boolean; sent: boolean; reason?: string; }

  export async function runDailyEngagement(deps: {
    settings: AsyncSettingsRepository;
    repo: D1EngagementRepository;
    anthropic: AnthropicEngagementClient;
    threads: WorkerThreadsClient;
    products: TrafficRepository;
    nowIso: string;
  }): Promise<EngagementRunResult>;
  ```

- [ ] **Step 1: Write the failing test for the disabled/no-connection short-circuit**

```ts
import { describe, expect, it, vi } from "vitest";
import { runDailyEngagement } from "../worker/engagement/run.js";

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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/engagement-run.test.ts`
Expected: FAIL — `worker/engagement/run.js` does not exist yet.

- [ ] **Step 3: Implement the guards, then run again to confirm they pass**

Implement just enough of `runDailyEngagement` to satisfy these three guards, in order (check `engagementEnabled`, then `repo.hasRepliedToday`, then `settings.getThreadsConnection()` is non-null), returning early before touching `anthropic`/`threads`/`products` at all if any guard fails.

Run: `npx vitest run tests/engagement-run.test.ts` — expect these three tests PASS (later steps below add more).

- [ ] **Step 4: Write the failing test for discovery, filtering, and app-pool restriction**

```ts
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
```

- [ ] **Step 5: Implement discovery recording and the app-pool filter**

Extend `runDailyEngagement`: call `anthropic.discoverCandidates()`, record each result via `repo.createCandidateIfNew({ source: "search", postUrl: discovered.postUrl, postTextSnapshot: discovered.snippet, discoveredAt: nowIso })` (ignore the `null` return for an already-known URL); then read `repo.listPending()`; for the app pool passed to `screenAndDraft`, filter `products.listProducts()` down to `p => ENGAGEMENT_APP_SLUGS.includes(p.slug)` — never pass the raw unfiltered list. When calling `screenAndDraft` for a pending candidate, pass `postText: candidate.postTextSnapshot`.

Run: `npx vitest run tests/engagement-run.test.ts` — expect all four tests so far PASS.

- [ ] **Step 6: Write the failing test for the send path and the blocked-access fallback**

```ts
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
});
```

- [ ] **Step 7: Implement the send path**

For each pending candidate in order: resolve its post id via `threads.resolvePostId`; on `null`, `markStatus(id, "failed", "post not resolvable")` and continue to the next candidate (do not stop the day for an unresolvable URL). On a resolved id, call `repo.markResolved(id, resolvedId)` immediately — the column exists precisely so a later reader can see what `reply_to_id` a send actually used, and a resolve that's never persisted is dead schema. Then call `anthropic.screenAndDraft`; if not relevant, `markStatus(id, "skipped_not_relevant")` and continue. If relevant, attempt `threads.publishReply(connection.accessToken, resolvedId, replyText)`:
- On success: `repo.markReplied(...)`, return `{ ran: true, sent: true }` — do not look at any further candidate.
- On failure: `repo.markStatus(id, "blocked_pending_advanced_access", error.message)`, return `{ ran: true, sent: false, reason: "blocked_pending_advanced_access" }` immediately — a send attempt (successful or not) always ends the day's run, matching the 1-reply/day cap.

This is the deliberate, documented limitation the design doc and this plan both flag: **every** send failure is currently classified as `blocked_pending_advanced_access`, not just ones that are provably a Meta permission error, because the real error shape can't be observed until Advanced Access is actually being tested against a live foreign post. If a different failure mode (rate limit, network error) shows up in the `blocked_pending_advanced_access` log after Advanced Access is granted, that is the signal to add a narrower check — not something to guess at now.

If `listPending()` is exhausted with no relevant candidate at all, return `{ ran: true, sent: false, reason: "no_relevant_candidate" }`.

- [ ] **Step 8: Run the full test file**

Run: `npx vitest run tests/engagement-run.test.ts`
Expected: all tests PASS.

- [ ] **Step 9: Commit**

```bash
git add worker/engagement/run.ts tests/engagement-run.test.ts
git commit -m "feat: add the daily engagement orchestration"
```

---

### Task 6: Daily cron wiring

**Files:**
- Modify: `worker/types.ts` (`ScheduledController` gains `cron: string`)
- Modify: `worker/index.ts`
- Modify: `worker/app.ts` (new `scheduledEngagement` method)
- Modify: `wrangler.jsonc`

**Interfaces:**
- Consumes: `runDailyEngagement` (Task 5), `D1EngagementRepository`, `AnthropicEngagementClient`, `WorkerThreadsClient` (already constructed in `WorkerApp`'s constructor for `threads`; add `engagementRepo` and `anthropic` alongside it the same way).
- Produces: `WorkerApp.scheduledEngagement(nowIso: string): Promise<void>` — never throws (same convention as every other step inside `scheduled()`).

- [ ] **Step 1: Add the second Cron Trigger**

In `wrangler.jsonc`, change `"triggers": { "crons": ["* * * * *"] }` to `"triggers": { "crons": ["* * * * *", "0 17 * * *"] }` (17:00 UTC / 9am Pacific — adjustable later, not load-bearing).

- [ ] **Step 2: Add `cron` to `ScheduledController` and branch in `worker/index.ts`**

```ts
export interface ScheduledController {
  scheduledTime: number;
  cron: string;
}
```

```ts
async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  const app = new WorkerApp(env);
  const nowIso = new Date(controller.scheduledTime).toISOString();
  if (controller.cron === "0 17 * * *") {
    await app.scheduledEngagement(nowIso);
    return;
  }
  await app.scheduled(nowIso);
}
```

- [ ] **Step 3: Add `scheduledEngagement` to `WorkerApp`**

In `worker/app.ts`'s constructor, add `this.engagementRepo = new D1EngagementRepository(env.DB);` and `this.anthropic = new AnthropicEngagementClient(env);` alongside the existing `this.threads = new WorkerThreadsClient(env);`.

```ts
async scheduledEngagement(nowIso: string): Promise<void> {
  try {
    await runDailyEngagement({
      settings: this.settings, repo: this.engagementRepo, anthropic: this.anthropic,
      threads: this.threads, products: new TrafficRepository(this.env.DB), nowIso
    });
  } catch (error) {
    // Same discipline as every other scheduled() step: a fault here must
    // never take down the rest of the cron dispatch.
    console.error("daily engagement run failed", error);
  }
}
```

- [ ] **Step 4: Run the existing route/worker test suite to confirm nothing broke**

Run: `npx vitest run`
Expected: all existing tests PASS (this task adds no new unit test — the per-dependency behavior is already covered by Tasks 2–5; the cron-string branch itself has no existing test harness to extend in this repo, matching how `checkGeoSignals`'s own daily-gate has none either).

- [ ] **Step 5: Commit**

```bash
git add worker/types.ts worker/index.ts worker/app.ts wrangler.jsonc
git commit -m "feat: wire the daily engagement run to its own Cron Trigger"
```

---

### Task 7: Status page, manual submission, and the enable switch

**Files:**
- Create: `src/views/engagement.ts`
- Modify: `src/views/render.ts` (`nav()` items list)
- Modify: `worker/app.ts` (routes)
- Modify: `tests/routes.test.ts`

**Interfaces:**
- Consumes: `D1EngagementRepository.listRecent`/`createCandidateIfNew` (Task 2), `AsyncSettingsRepository.getSettings`/`saveSettings` (existing).
- Produces: `renderEngagementPage(input: { candidates: EngagementCandidate[]; engagementEnabled: boolean; flash?: string; appName?: string }): string`; routes `GET /engagement`, `POST /engagement/submit`, `POST /engagement/toggle`.

- [ ] **Step 1: Add the page to the route list test**

In `tests/routes.test.ts`, add `"/engagement"` to the `GET_PAGE_ROUTES` array.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/routes.test.ts`
Expected: FAIL (404) on `/engagement` — the route does not exist yet.

- [ ] **Step 3: Write `renderEngagementPage`**

Model it directly on `renderHistoryPage` (table of recent candidates: source, status pill, post URL as a link via `safeHref`, replied app slug, error message) plus two small forms above the table — a GET-less `<form method="post" action="/engagement/toggle">` with a single `engagementEnabled` checkbox and submit button, and a `<form method="post" action="/engagement/submit">` with one `postUrl` text input. Add `["/engagement", "Engagement"]` to the `items` array in `nav()` in `src/views/render.ts`.

- [ ] **Step 4: Add the three routes to `worker/app.ts`**

```ts
if (request.method === "GET" && path === "/engagement") {
  const current = await settings.getSettings();
  return html(renderEngagementPage({ appName, candidates: await this.engagementRepo.listRecent(30), engagementEnabled: current.engagementEnabled, flash: url.searchParams.get("flash") ?? undefined }));
}
if (request.method === "POST" && path === "/engagement/submit") {
  const input = await form(request);
  const postUrl = (input.get("postUrl") ?? "").trim();
  if (!/^https:\/\/www\.threads\.(com|net)\//.test(postUrl)) {
    return redirect(`/engagement?flash=${encodeURIComponent("That doesn't look like a threads.com/threads.net post URL.")}`);
  }
  const created = await this.engagementRepo.createCandidateIfNew({ source: "manual", postUrl, discoveredAt: new Date().toISOString() });
  return redirect(`/engagement?flash=${encodeURIComponent(created ? "Added. It takes priority over search results tomorrow." : "Already tracked.")}`);
}
if (request.method === "POST" && path === "/engagement/toggle") {
  const input = await form(request);
  const current = await settings.getSettings();
  await settings.saveSettings({ ...current, engagementEnabled: input.has("engagementEnabled") });
  return redirect("/engagement?flash=Saved.");
}
```

- [ ] **Step 5: Run the full test suite**

Run: `npx vitest run`
Expected: all tests PASS, including the new `/engagement` entry in `GET_PAGE_ROUTES`.

- [ ] **Step 6: Commit**

```bash
git add src/views/engagement.ts src/views/render.ts worker/app.ts tests/routes.test.ts
git commit -m "feat: add the engagement status page, manual submission, and enable switch"
```

---

## After this plan lands

- Set the `ANTHROPIC_API_KEY` secret: `npx wrangler secret put ANTHROPIC_API_KEY`.
- Apply `migrations/0011_engagement.sql` to the remote D1 database (same two-command pattern as every prior migration, documented inside the file).
- File the actual Meta App Review submission for Advanced Access (business verification, screencast, privacy policy URL) — this is on Ryan, outside this repo, same as the account-rebrand step in the Instagram automation doc. Nothing in this plan sends a single live reply until that's approved; until then, `/engagement` will show real `blocked_pending_advanced_access` rows every day it finds a relevant candidate, which is the intended, visible "it's working, just not live yet" state.
