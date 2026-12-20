# Flywheel Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut Flywheel's nav to four primary views (Needs approval, Scheduled & history, Deployed apps, Traffic), replace the approval row with a real Threads-post preview, add a Cloudflare-sourced Deployed Apps view, and re-theme the whole app to Theme A ("Threads Native": black/white, pill buttons, system sans).

**Architecture:** No new runtime dependencies. All changes are within the existing Cloudflare Worker (`worker/`) + server-rendered views (`src/views/`) + D1 pattern. One new read-only Cloudflare REST client (`worker/deployed-apps/cloudflare.ts`) fetches Workers/Pages data live on each page load — no new D1 table, no caching layer, matching the existing `fetchImpl`-injectable pattern already used by `worker/traffic/cloudflare.ts`.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Vitest, server-rendered HTML (no client framework).

**Spec:** `docs/superpowers/specs/2026-12-19-flywheel-redesign-design.md`

## Global Constraints

- Theme A exact values (from the approved FigCraft mockups, `docs/flywheel-needs-approval-theme-options.figcraft`): background `#FFFFFF`, sidebar background `#FAFAFA`, ink `#101010`, muted `#6B6B6B` / `#8E8E8E`, line/border `#E5E5E5`, primary action (button/active nav fill) `#000000` with white text, danger/reject `#ED4956`, preview-pill background `#F0F0F0`. Font: `"Helvetica Neue", Arial, sans-serif` for body/UI, `"SFMono-Regular", "Menlo", monospace` for timestamps/short URLs (already the existing `.mono` class — reuse it). Pill radius `999px` everywhere (nav items, buttons, status pills).
- Mock-card segmentation and thread-count MUST use `splitThreadSegments(draft.body, "")` — the same empty-string call `enqueueJob` makes (`worker/app.ts:118`) — never `draft.hashtags`, which no longer means inline hashtags.
- `draft.hashtags` is Threads' one required `topic_tag` now. Render it as a single label ("Posts to topic: " + value), never as hashtag chips.
- Approve is blocked (redirect with a flash message, same pattern as the existing empty-body check) when `draft.hashtags.trim()` is empty.
- Reject reuses the existing `POST /drafts/:id/delete` route. No new route, no new DB column, no migration.
- Deployed Apps data comes only from Cloudflare (`GET /accounts/{CF_ACCOUNT_ID}/workers/scripts` and `GET /accounts/{CF_ACCOUNT_ID}/pages/projects`, base `https://api.cloudflare.com/client/v4`) — no GitHub involved anywhere. `CF_API_TOKEN` and `CF_ACCOUNT_ID` are both already set in `.env` for local dev (confirmed working against the real account during the design spike) and already declared on `Env` in `worker/types.ts`.
- Deployed Apps has no D1 table and no caching in this plan — every page load calls Cloudflare live, and "Rescan" is just a link back to the same page. This is an explicit, documented v1 simplification (see Task 4), not an oversight.
- `products` (the `products` D1 table, `TrafficRepository`, `GET/POST /products`) is **not removed or changed**. It keeps backing Compose's product picker and Links' product labels exactly as today. Deployed Apps is a new, independent, read-only view — it does not replace or write to `products`. The `/products` route stays reachable (unlisted in nav, like `/drafts`), for whenever a new product needs registering for promotion purposes. This is a plan-level call, not something the spec decided explicitly — flag it for review if it's wrong.
- Nothing in this plan changes the Threads OAuth flow, the publish/dry-run pipeline beyond the one Approve-time validation above, or `splitThreadSegments`'s own logic.
- Each task below is independently safe to merge and deploy on its own — the repo auto-deploys on every merge to main with no staging gate (`64dd183`).

## Review Focus

- A draft with an empty or whitespace-only `hashtags` field reaching the Needs Approval card: the card must show a visible warning and Approve must redirect with a clear flash message, not silently 500 or publish with a broken topic tag. (Task 2)
- A draft whose body splits into more than one segment under `splitThreadSegments(draft.body, "")`: the card's "posts as an N-part thread" note must reflect the *real* publish segmentation, not a count derived from the old hashtags-in-body behavior. (Task 2)
- The Cloudflare API call in Deployed Apps failing or returning zero results (revoked token, network error, or a genuinely empty account): the list page must render a clear "couldn't load" or "no apps found" state, never crash the request or silently render an empty table indistinguishable from an error. (Task 4)
- `GET /scheduled` with zero schedules and zero published/simulated jobs: both the "Scheduled" and "History" sections must render their existing empty-state copy without erroring when the underlying arrays are empty. (Task 3)
- Visiting `/deployed-apps/:id` for an app id that no longer exists (renamed/deleted on Cloudflare since the list was last loaded): must return 404, not crash on `undefined`. (Task 4)

---

## Task 1: Re-theme to Theme A (CSS only)

**Files:**
- Modify: `src/public/styles/app.css`
- Test: `tests/theme.test.ts` (new)

**Interfaces:**
- Consumes: nothing new — every existing view already renders through the shared `.card`, `.pill`, `.button`, `.nav`, `.mono`, `var(--*)` classes/tokens defined in this file.
- Produces: nothing new for later tasks to consume; later tasks keep using the same class names.

- [ ] **Step 1: Write the failing test**

```ts
// tests/theme.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/public/styles/app.css", import.meta.url), "utf8");

describe("Theme A tokens", () => {
  it("uses the Theme A palette, not the old warm cream/terracotta one", () => {
    expect(css).toContain("--bg: #ffffff");
    expect(css).toContain("--ink: #101010");
    expect(css).toContain("--accent: #000000");
    expect(css).toContain("--line: #e5e5e5");
    expect(css).not.toContain("#c85c2c");
    expect(css).not.toContain("Iowan Old Style");
  });

  it("uses Helvetica Neue as the body font", () => {
    expect(css).toMatch(/font-family:\s*"Helvetica Neue"/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/theme.test.ts`
Expected: FAIL (old tokens still present)

- [ ] **Step 3: Rewrite the `:root` tokens and base rules in `src/public/styles/app.css`**

Replace the `:root` block's values with: `--bg: #ffffff; --card: #ffffff; --ink: #101010; --muted: #6b6b6b; --line: #e5e5e5; --accent: #000000; --accent-strong: #000000; --accent-soft: #f0f0f0; --success: #1c7a47; --danger: #ed4956; --shadow: none; --radius: 16px;`. Set `body`'s `font-family` to `"Helvetica Neue", Arial, sans-serif` and remove the `background` gradient (flat `var(--bg)` instead). Remove `.hero`'s gradient/shadow (flat background, border only) — it stays structurally for this task since the shell itself isn't restructured until Task 5. Update `.nav a.active`, `button`/`.button`, and `.pill.*` to use the new flat tokens (no shadows) and keep the existing `999px` pill radius already in place. Update `.mono` to lead with `"SFMono-Regular", "Menlo", monospace` (Menlo second is already there — just confirm/keep ordering matching the Global Constraints line).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/theme.test.ts`
Expected: PASS

- [ ] **Step 5: Run the full suite to confirm no view snapshot/string assertion broke**

Run: `npm test`
Expected: PASS (existing tests assert on class names and HTML structure, not literal colors, so none should break — if one does, it was asserting a color value directly and needs its expected value updated to match Theme A, not reverted)

- [ ] **Step 6: Commit**

```bash
git add src/public/styles/app.css tests/theme.test.ts
git commit -m "feat: re-theme to Theme A (black/white, Helvetica Neue, flat pills)"
```

---

## Task 2: Needs Approval mock card, topic-tag correctness, Reject

**Files:**
- Modify: `src/views/render.ts` (`renderDashboardPage`'s `needsApproval` block, lines ~146-163)
- Modify: `worker/app.ts` (the `approveDraft` route handler, lines ~862-869)
- Test: `tests/views.test.ts` (extend), `tests/approval.test.ts` (extend)

**Interfaces:**
- Consumes: `splitThreadSegments(body: string, hashtags = "", limit = 500): string[]` from `src/lib/text.js` (existing, unchanged).
- Produces: no new exports — `renderDashboardPage`'s public signature is unchanged (same `input` shape it already has).

- [ ] **Step 1: Write the failing view tests**

```ts
// tests/views.test.ts additions
it("needs-approval card shows the full body, not a 180-char snippet", () => {
  const longBody = "x".repeat(300);
  const html = renderDashboardPage({
    ...emptyDashboard,
    needsApproval: [{ id: "d1", title: "T", body: longBody, hashtags: "mytopic" /* ...other Draft fields as needed, minimal valid Draft */ } as any]
  });
  expect(html).toContain(longBody);
});

it("shows a single topic label, not hashtag chips", () => {
  const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ hashtags: "mytopic" })] });
  expect(html).toContain("Posts to topic: mytopic");
});

it("warns and does not show a topic label when hashtags is blank", () => {
  const html = renderDashboardPage({ ...emptyDashboard, needsApproval: [draftFixture({ hashtags: "" })] });
  expect(html).toMatch(/topic tag/i);
  expect(html).not.toContain("Posts to topic:");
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
```

Add a small local `draftFixture(overrides: Partial<Draft>): Draft` helper at the top of `tests/views.test.ts` that fills every required `Draft` field with a harmless default (`id: "d1", title: "T", body: "hello", hashtags: "mytopic", ...`), so each test only states the field it cares about.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/views.test.ts`
Expected: FAIL — current markup has no "Posts to topic", no "part thread" copy, no per-card delete form.

- [ ] **Step 3: Rewrite the `needsApproval` block in `renderDashboardPage` (`src/views/render.ts`)**

For each draft, compute `const segments = splitThreadSegments(draft.body, "");` and `const topic = draft.hashtags.trim();`. Render, in place of the current title+180-char-snippet row: a placeholder avatar (reuse the existing inline-style pattern already in the file, a plain gray circle `div`), `@yourbrand` and "Preview · not yet posted", the full `draft.body` (no `.slice`), `segments.length > 1 ? "Posts as a N-part thread" : ""`, and either `Posts to topic: ${escapeHtml(topic)}` when `topic` is non-empty or a visible warning (e.g. a `pill error`-style span reading "Missing topic tag — add one before this can be approved") when it's blank. Keep the existing Approve `<form action="/drafts/:id/approve">`; add a second `<form method="post" action="/drafts/${id}/delete">` with a "Reject" button (reuse the existing `data-confirm` attribute convention seen on the schedule-delete button, e.g. `data-confirm="Reject and delete this draft?"`); add an `<a href="/drafts?draftId=${id}">Edit</a>` link (the existing Drafts editor route, unchanged).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/views.test.ts`
Expected: PASS

- [ ] **Step 5: Write the failing route-level test for the Approve guard**

```ts
// tests/approval.test.ts addition, inside a route-level describe using createTestWorker
it("blocks approval when the draft has no topic tag", async () => {
  const w = createTestWorker();
  w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, created_at, updated_at) VALUES ('d1','T','hello','','t','t')`);
  const response = await w.postForm("/drafts/d1/approve", {});
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toMatch(/flash=.*topic/i);
  const row = await w.db.prepare("SELECT approved_at FROM drafts WHERE id='d1'").first<{ approved_at: string | null }>();
  expect(row?.approved_at).toBeNull();
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npx vitest run tests/approval.test.ts`
Expected: FAIL (today's handler only checks `body.trim()`, not `hashtags`)

- [ ] **Step 7: Add the guard to the approve route in `worker/app.ts`**

In the `approveDraft` handler, add a check alongside the existing `if (!draft || !draft.body.trim())` one: `if (!draft.hashtags.trim()) return redirect("/?flash=Add%20a%20topic%20tag%20before%20approving.");`.

- [ ] **Step 8: Run tests to verify they pass**

Run: `npx vitest run tests/approval.test.ts && npm test`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/views/render.ts worker/app.ts tests/views.test.ts tests/approval.test.ts
git commit -m "feat: real Threads-post preview on Needs Approval, fix topic-tag display, add Reject"
```

---

## Task 3: Merge Scheduled & History into one view

**Files:**
- Create: `src/views/scheduled-history.ts` (new `renderScheduledHistoryPage`)
- Modify: `worker/app.ts` (replace the `GET /schedules` and `GET /history` handlers with one `GET /scheduled` handler; update the two redirect targets inside the existing `POST /schedules` and `POST /schedules/:id/delete` handlers from `/schedules?flash=...` to `/scheduled?flash=...`)
- Modify: `src/views/render.ts` (remove `renderSchedulesPage` and `renderHistoryPage` — their markup moves into the new file; keep every other export unchanged)
- Modify: `tests/routes.test.ts` (`GET_PAGE_ROUTES`: replace `"/schedules"`, `"/history"` with `"/scheduled"`)
- Test: `tests/scheduled-history.test.ts` (new)

**Interfaces:**
- Consumes: `ScheduleWithDraft`, `PublishJob`, `Draft` from `src/types/domain.js` (existing, unchanged); `statusPill`, `escapeHtml`, `renderPage`, `MONTH_NAMES` helpers already exported from `src/views/render.js` (unchanged — keep them exported, just stop using two of the page-render functions there).
- Produces: `renderScheduledHistoryPage(input: { drafts: Draft[]; schedules: ScheduleWithDraft[]; jobs: PublishJob[]; defaultTimeZone: string; flash?: string; appName?: string }): string`, exported from `src/views/scheduled-history.js`, for Task 5 to import when wiring nav.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/scheduled-history.test.ts
import { describe, expect, it } from "vitest";
import { renderScheduledHistoryPage } from "../src/views/scheduled-history.js";

const base = { drafts: [], schedules: [], jobs: [], defaultTimeZone: "America/Vancouver" };

describe("scheduled & history", () => {
  it("shows both empty states with nothing in either list", () => {
    const html = renderScheduledHistoryPage(base);
    expect(html).toMatch(/no schedules/i);
    expect(html).toMatch(/no jobs|nothing published/i);
  });

  it("is reachable at /scheduled and /schedules and /history are gone", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker();
    expect((await w.get("/scheduled")).status).toBe(200);
    expect((await w.get("/schedules")).status).toBe(404);
    expect((await w.get("/history")).status).toBe(404);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/scheduled-history.test.ts`
Expected: FAIL — module does not exist yet.

- [ ] **Step 3: Create `src/views/scheduled-history.ts`**

Move `renderSchedulesPage`'s "Create schedule" form, "How scheduling works" card, and "Saved schedules" table verbatim, and `renderHistoryPage`'s "Publish history" table verbatim, into one `renderScheduledHistoryPage` function rendered via `renderPage({ title: "Scheduled & history", active: "/scheduled", ... })`, "Scheduled" content first, "History" content second, each under its own `<h2>`. Delete `renderSchedulesPage` and `renderHistoryPage` from `src/views/render.ts`.

- [ ] **Step 4: Update `worker/app.ts`**

Replace the `GET /schedules` and `GET /history` `if` blocks with one: `if (request.method === "GET" && path === "/scheduled") return html(renderScheduledHistoryPage({ appName, drafts: await drafts.listDrafts(), schedules: await schedules.listSchedules(), jobs: await jobs.listRecentJobs(50), defaultTimeZone: this.env.DEFAULT_TIME_ZONE, flash: url.searchParams.get("flash") ?? undefined }));`. Update the two `redirect("/schedules?flash=...")` calls (in `POST /schedules` and `POST /schedules/:id/delete`) to `redirect("/scheduled?flash=...")`. Add the import: `import { renderScheduledHistoryPage } from "../src/views/scheduled-history.js";` and remove `renderSchedulesPage, renderHistoryPage` from the existing `render.js` import line.

- [ ] **Step 5: Update `tests/routes.test.ts`**

In `GET_PAGE_ROUTES`, replace `"/schedules", "/history"` with `"/scheduled"`.

- [ ] **Step 6: Run tests to verify they pass**

Run: `npx vitest run tests/scheduled-history.test.ts tests/routes.test.ts && npm test`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/views/scheduled-history.ts src/views/render.ts worker/app.ts tests/scheduled-history.test.ts tests/routes.test.ts
git commit -m "feat: merge Schedules and History into one Scheduled & history view"
```

---

## Task 4: Deployed Apps (Cloudflare-sourced, new)

**Files:**
- Create: `worker/deployed-apps/cloudflare.ts`
- Create: `src/views/deployed-apps.ts`
- Modify: `worker/app.ts` (add `GET /deployed-apps`, `GET /deployed-apps/:id`)
- Test: `tests/deployed-apps.test.ts` (new)

**Interfaces:**
- Consumes: `Env.CF_API_TOKEN`, `Env.CF_ACCOUNT_ID` (both already declared on `Env` in `worker/types.ts`, both already set in `.env`).
- Produces:
  - `export interface DeployedApp { id: string; name: string; kind: "worker" | "pages"; url: string | null; status: "live" | "building" | "failed"; lastDeployAt: string | null; }`
  - `export type FetchLike = typeof fetch;`
  - `export async function listDeployedApps(options: { accountId: string; apiToken: string; fetchImpl?: FetchLike }): Promise<DeployedApp[]>` from `worker/deployed-apps/cloudflare.js`
  - `export function renderDeployedAppsPage(input: { apps: DeployedApp[]; loadError?: string; appName?: string; flash?: string }): string`
  - `export function renderDeployedAppDetailPage(input: { app: DeployedApp; appName?: string; flash?: string }): string` from `src/views/deployed-apps.js`

- [ ] **Step 1: Write the failing client test**

```ts
// tests/deployed-apps.test.ts
import { describe, expect, it, vi } from "vitest";
import { listDeployedApps, type FetchLike } from "../worker/deployed-apps/cloudflare.js";

function fakeFetch(bodies: Record<string, unknown>): FetchLike {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/workers/scripts")) return new Response(JSON.stringify(bodies.workers));
    if (url.includes("/pages/projects")) return new Response(JSON.stringify(bodies.pages));
    throw new Error(`unexpected fetch: ${url}`);
  }) as unknown as FetchLike;
}

describe("listDeployedApps", () => {
  it("maps Workers scripts and Pages projects into one sorted list", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [{ id: "my-worker", modified_on: "2026-12-01T00:00:00Z" }] },
      pages: { success: true, result: [{ name: "my-pages", domains: ["my-pages.pages.dev", "example.com"], latest_deployment: { latest_stage: { status: "success" }, modified_on: "2026-12-02T00:00:00Z" } }] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps).toHaveLength(2);
    const worker = apps.find((a) => a.kind === "worker");
    expect(worker).toMatchObject({ name: "my-worker", status: "live", url: null });
    const pages = apps.find((a) => a.kind === "pages");
    expect(pages).toMatchObject({ name: "my-pages", status: "live", url: "https://example.com" });
  });

  it("maps a Pages project still building to status building, and a failed one to failed", async () => {
    const fetchImpl = fakeFetch({
      workers: { success: true, result: [] },
      pages: { success: true, result: [
        { name: "p1", domains: ["p1.pages.dev"], latest_deployment: { latest_stage: { status: "building" } } },
        { name: "p2", domains: ["p2.pages.dev"], latest_deployment: { latest_stage: { status: "failure" } } }
      ] }
    });
    const apps = await listDeployedApps({ accountId: "acct1", apiToken: "tok", fetchImpl });
    expect(apps.find((a) => a.name === "p1")?.status).toBe("building");
    expect(apps.find((a) => a.name === "p2")?.status).toBe("failed");
  });

  it("throws on a Cloudflare error response, rather than returning an empty list", async () => {
    const fetchImpl = fakeFetch({ workers: { success: false, errors: [{ message: "bad token" }] }, pages: { success: true, result: [] } });
    await expect(listDeployedApps({ accountId: "acct1", apiToken: "bad", fetchImpl })).rejects.toThrow(/bad token/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/deployed-apps.test.ts`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement `worker/deployed-apps/cloudflare.ts`**

Mirror `worker/traffic/cloudflare.ts`'s `fetchImpl` pattern. `listDeployedApps` makes two `GET` calls against `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts` and `.../pages/projects` with `Authorization: Bearer ${apiToken}`, throws `new Error(...)` joining `.errors[].message` when `success` is `false` on either call (same discipline as `runQuery` in the existing traffic client — a bad token must not look like zero apps), and maps: each worker `{ id: w.id, name: w.id, kind: "worker", url: null, status: "live", lastDeployAt: w.modified_on ?? null }`; each Pages project `{ id: "pages:" + p.name, name: p.name, kind: "pages", url: (p.domains.find(d => !d.endsWith(".pages.dev")) ?? p.domains[0]) ? \`https://${p.domains.find(d => !d.endsWith(".pages.dev")) ?? p.domains[0]}\` : null, status: p.latest_deployment?.latest_stage?.status === "success" ? "live" : p.latest_deployment?.latest_stage?.status === "failure" ? "failed" : "building", lastDeployAt: p.latest_deployment?.modified_on ?? null }`. Prefix worker ids with `"worker:"` to match the Pages `"pages:"` prefix (so `id` is always `${kind}:${name}`, parseable by the detail route). Sort the combined list by `name`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/deployed-apps.test.ts`
Expected: PASS

- [ ] **Step 5: Write the failing view test**

```ts
// tests/deployed-apps.test.ts addition
import { renderDeployedAppsPage, renderDeployedAppDetailPage } from "../src/views/deployed-apps.js";

describe("Deployed Apps views", () => {
  it("shows a load-error state distinctly from an empty list", () => {
    const errorHtml = renderDeployedAppsPage({ apps: [], loadError: "Cloudflare request failed: bad token" });
    expect(errorHtml).toMatch(/couldn.t load|failed/i);
    const emptyHtml = renderDeployedAppsPage({ apps: [] });
    expect(emptyHtml).not.toMatch(/couldn.t load|failed/i);
  });

  it("lists each app with its source and status", () => {
    const html = renderDeployedAppsPage({ apps: [{ id: "worker:my-worker", name: "my-worker", kind: "worker", url: null, status: "live", lastDeployAt: null }] });
    expect(html).toContain("my-worker");
    expect(html).toMatch(/Cloudflare Worker/);
  });

  it("detail page renders the app's fields", () => {
    const html = renderDeployedAppDetailPage({ app: { id: "pages:playorbit", name: "playorbit", kind: "pages", url: "https://quirky.gg", status: "live", lastDeployAt: "2026-12-18T00:00:00Z" } });
    expect(html).toContain("playorbit");
    expect(html).toContain("quirky.gg");
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npx vitest run tests/deployed-apps.test.ts`
Expected: FAIL — `src/views/deployed-apps.ts` does not exist.

- [ ] **Step 7: Implement `src/views/deployed-apps.ts`**

`renderDeployedAppsPage`: if `loadError` is set, render a single error card ("Couldn't load deployed apps: " + escaped message) and nothing else. Otherwise, if `apps.length === 0`, render an empty-state card ("No deployed apps found."). Otherwise render one row per app: name (linking to `/deployed-apps/${encodeURIComponent(app.id)}`), a source pill ("Cloudflare Worker" / "Cloudflare Pages" by `kind`), a status pill (`live` → success tone, `building` → warn tone, `failed` → error tone, reusing the existing `.pill.success/.warn/.error` classes from `app.css`), and `lastDeployAt` formatted with the existing `formatDateTime` helper from `src/lib/time.js` when present, else "—". Header includes a "Rescan" link that is just `<a href="/deployed-apps">Rescan</a>`. `renderDeployedAppDetailPage`: a "Back to Deployed apps" link, the app's name/url/kind/status/lastDeployAt.

- [ ] **Step 8: Run test to verify it passes**

Run: `npx vitest run tests/deployed-apps.test.ts`
Expected: PASS

- [ ] **Step 9: Write the failing route test**

```ts
// tests/deployed-apps.test.ts addition
describe("Deployed Apps routes", () => {
  it("GET /deployed-apps renders a load-error state when Cloudflare env vars are missing", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined });
    const html = await (await w.get("/deployed-apps")).text();
    expect(html).toMatch(/couldn.t load|not configured/i);
  });

  it("GET /deployed-apps/:id 404s for an unknown id", async () => {
    const { createTestWorker } = await import("./helpers/worker.js");
    const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined });
    expect((await w.get("/deployed-apps/worker:nope")).status).toBe(404);
  });
});
```

- [ ] **Step 10: Run test to verify it fails**

Run: `npx vitest run tests/deployed-apps.test.ts`
Expected: FAIL — routes don't exist yet.

- [ ] **Step 11: Add the routes in `worker/app.ts`**

```ts
if (request.method === "GET" && path === "/deployed-apps") {
  if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) {
    return html(renderDeployedAppsPage({ appName, apps: [], loadError: "Cloudflare is not configured (CF_API_TOKEN/CF_ACCOUNT_ID missing)." }));
  }
  try {
    const apps = await listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN });
    return html(renderDeployedAppsPage({ appName, apps, flash: url.searchParams.get("flash") ?? undefined }));
  } catch (error) {
    return html(renderDeployedAppsPage({ appName, apps: [], loadError: error instanceof Error ? error.message : String(error) }));
  }
}
const deployedAppDetail = path.match(/^\/deployed-apps\/([^/]+)$/);
if (request.method === "GET" && deployedAppDetail) {
  if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) return new Response("Not found", { status: 404 });
  const apps = await listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN }).catch(() => []);
  const app = apps.find((a) => a.id === decodeURIComponent(deployedAppDetail[1]));
  if (!app) return new Response("Not found", { status: 404 });
  return html(renderDeployedAppDetailPage({ appName, app }));
}
```

Add imports: `import { listDeployedApps } from "./deployed-apps/cloudflare.js";` and `import { renderDeployedAppsPage, renderDeployedAppDetailPage } from "../src/views/deployed-apps.js";`.

- [ ] **Step 12: Run tests to verify they pass**

Run: `npx vitest run tests/deployed-apps.test.ts && npm test`
Expected: PASS

- [ ] **Step 13: Commit**

```bash
git add worker/deployed-apps/cloudflare.ts src/views/deployed-apps.ts worker/app.ts tests/deployed-apps.test.ts
git commit -m "feat: add Deployed Apps view, sourced live from Cloudflare Workers + Pages"
```

---

## Task 5: Sidebar shell, nav cut to 4 primary + 4 secondary

**Files:**
- Modify: `src/views/render.ts` (`renderPage`, `nav` function, lines ~66-112)
- Modify: `src/public/styles/app.css` (shell/sidebar layout rules)
- Modify: `src/views/compose.ts`, `src/views/engagement.ts`, `src/views/traffic.ts` (pass `showBackLink: true` to their `renderPage` calls — see Step 3)
- Test: `tests/views.test.ts` (extend), `tests/routes.test.ts` (extend)

**Interfaces:**
- Consumes: `renderScheduledHistoryPage` (Task 3), `renderDeployedAppsPage` (Task 4) — already wired to routes `/scheduled` and `/deployed-apps` by those tasks; this task only changes what the nav *links to*, not any route handler.
- Produces: `renderPage(input: { title: string; body: string; active: string; flash?: string; appName?: string; showBackLink?: boolean }): string` — the one new optional field on the existing, already-widely-used signature. Every other current caller is unaffected (the field defaults to falsy).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/views.test.ts additions, replacing the existing "links to traffic, products, and links" test
it("primary sidebar has exactly the four cut-down items", () => {
  const html = renderPage({ title: "T", body: "", active: "/" });
  for (const href of ["/", "/scheduled", "/deployed-apps", "/traffic"]) {
    expect(html).toContain(`href="${href}"`);
  }
  expect(html).not.toContain('href="/compose"');
});

it("secondary pages link out from a footer row and show a back link", () => {
  const html = renderPage({ title: "Compose", body: "", active: "/compose", showBackLink: true });
  expect(html).toContain('href="/compose"');
  expect(html).toMatch(/back to needs approval/i);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/views.test.ts`
Expected: FAIL (current nav lists ten items with no footer-row concept, no back link)

- [ ] **Step 3: Rewrite `nav()` and `renderPage()` in `src/views/render.ts`**

`nav(active: string)` renders two groups: the four primary items (`["/", "Needs approval"], ["/scheduled", "Scheduled & history"], ["/deployed-apps", "Deployed apps"], ["/traffic", "Traffic"]`, each `.active` when it matches `active`, same convention as today), and a secondary row of the four tucked-away links (`["/compose", "Compose"], ["/settings", "Settings"], ["/engagement", "Engagement"], ["/links", "Links"]`) rendered as plain text separated by `" · "`, with the one matching `active` bold (wrap it in a `<strong>`) and the rest muted (`class="muted"`). `renderPage` adds `${input.showBackLink ? '<a href="/">‹ Back to Needs approval</a>' : ""}` just above `${input.body}`. Update every call site that renders one of the four secondary pages (`renderComposePage` in `compose.ts`, `renderEngagementPage` in `engagement.ts`, `renderLinksPage` and the existing `renderProductsPage`/`renderTrafficPage` call sites in `traffic.ts` — only `renderLinksPage` needs `showBackLink: true`; `renderTrafficPage` is primary nav now, not secondary, so it does not) to pass `showBackLink: true` through to their `renderPage(...)` call. `renderProductsPage` (unlisted, `/products`) also gets `showBackLink: true` since it's reachable but not in either nav row.

- [ ] **Step 4: Update the shell layout in `src/public/styles/app.css`**

Replace `.shell`'s centered-column rules and remove `.hero` entirely (delete the `.hero`, `.hero h1`, `.hero p` rules — Theme A's mockups have no hero banner). Make `body`'s direct layout a `display: flex` row; `.nav` (now the sidebar) becomes `width: 240px; flex-shrink: 0; background: var(--card); border-right: 1px solid var(--line); padding: 28px 20px; display: flex; flex-direction: column; gap: 6px;` with primary nav items as block-level pill rows (reuse `border-radius: 10px` not `999px` here, matching the mockup's slightly-squarer sidebar item shape — note this is one radius value distinct from the `999px` pill buttons elsewhere, intentional per the mockup) and the secondary footer row pinned to the bottom (`margin-top: auto`). The main content area becomes `flex: 1; padding: 40px 48px;` replacing `.shell`'s old centered width/margin rules.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/views.test.ts && npm test`
Expected: PASS

- [ ] **Step 6: Update `tests/routes.test.ts`'s route list if needed**

`GET_PAGE_ROUTES` already includes `/compose`, `/settings`, `/engagement`, `/links`, `/products`, `/drafts` from before — no entries need removing, since none of those routes are deleted, only re-linked. No change expected here; run it to confirm.

Run: `npx vitest run tests/routes.test.ts`
Expected: PASS (unchanged)

- [ ] **Step 7: Commit**

```bash
git add src/views/render.ts src/public/styles/app.css src/views/compose.ts src/views/engagement.ts src/views/traffic.ts tests/views.test.ts
git commit -m "feat: sidebar shell, cut primary nav to four views, tuck the rest into a footer row"
```

---

## Task 6: Re-key Traffic to the Deployed Apps list

**Files:**
- Modify: `worker/app.ts` (`GET /traffic` handler, lines ~700-725)
- Modify: `src/views/traffic.ts` (`renderTrafficPage`'s per-entry header — only the field it reads for the app's name/url, not its metrics layout)
- Test: `tests/views-traffic.test.ts` (extend)

**Interfaces:**
- Consumes: `listDeployedApps` (Task 4), `DeployedApp` (Task 4), `TrafficRepository.listDaily`/`seriesFor`/`listActiveSources` (existing, unchanged — Traffic's actual metric storage/keying by `product_id` is untouched; this task only changes which list of names drives what's shown, see Step 3 for how a Deployed App maps to a traffic entry).
- Produces: no new exports.

- [ ] **Step 1: Write the failing test**

```ts
// tests/views-traffic.test.ts addition
it("Traffic page lists deployed apps by name, not the manually-added Products list", async () => {
  const { createTestWorker } = await import("./helpers/worker.js");
  const w = createTestWorker({ CF_API_TOKEN: undefined, CF_ACCOUNT_ID: undefined }); // forces an empty/safe deployed-apps list
  w.db.exec(`INSERT INTO products (id, slug, name, url, status, created_at, updated_at) VALUES ('p1','manualapp','Manual App Not From Cloudflare','https://example.com','active','t','t')`);
  const html = await (await w.get("/traffic")).text();
  expect(html).not.toContain("Manual App Not From Cloudflare");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/views-traffic.test.ts`
Expected: FAIL — today's `/traffic` still reads `TrafficRepository.listProducts()`.

- [ ] **Step 3: Update `GET /traffic` in `worker/app.ts`**

Replace `const [allSources, allProducts] = await Promise.all([traffic.listActiveSources(), traffic.listProducts()]);` and the `allProducts.map(...)` below it with a fetch of `listDeployedApps({ accountId: this.env.CF_ACCOUNT_ID, apiToken: this.env.CF_API_TOKEN })` (guard the missing-env case the same way as Task 4's `/deployed-apps` route — on missing config or a thrown error, pass an empty apps list through rather than crashing the page). There is no `product_id` for a `DeployedApp`, so its traffic series/sources can't be looked up via the existing `TrafficRepository` methods (those key on the `products` table's row ids) — for this task, render each deployed app with its name/url and `"No data"` where the metric values would go (the same `statValue(null)` rendering already used elsewhere for "no data collected"), rather than trying to force a lookup that has no matching key. Note this as a known gap for a later task: wiring real per-app metrics requires deciding how a `DeployedApp` maps to a `traffic_daily` row key, which the spec left to the builder and this task does not resolve.

- [ ] **Step 4: Update `renderTrafficPage` in `src/views/traffic.ts`**

Change its `products: Array<{ product: Product; series: ...; sources: ... }>` input shape's `product` field to accept `{ name: string; url: string }` (both `Product` and `DeployedApp` already satisfy this narrower shape — no need to change the type to `DeployedApp` explicitly, just narrow the field the function actually reads so either caller fits) and keep the rest of the render function unchanged (it already renders "No metrics recorded" when a product's series map is empty, which every deployed app will show under this task).

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/views-traffic.test.ts && npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add worker/app.ts src/views/traffic.ts tests/views-traffic.test.ts
git commit -m "feat: key Traffic off the Deployed Apps list instead of manually-added Products"
```

---

## Self-review notes

- **Spec coverage:** every "Decided design" section in the spec has a task — Needs approval (Task 2), Scheduled & history (Task 3), Deployed apps (Task 4), Traffic (Task 6), Secondary pages + visual theme (Tasks 1 and 5). The spec's "What's left to the builder" items are resolved explicitly above (Products stays separate — Global Constraints; deploy-history endpoints deferred — Task 4 Step 7's scope note; D1 caching for Deployed Apps — Global Constraints says none for v1).
- **Known scope gap, flagged rather than silently resolved:** `generateDraft`/`fallbackDraft` in `worker/app.ts` still produce multi-token `hashtags` values (e.g. `"#threads #buildinpublic #ai"`) via `normalizeHashtags`, which is not a valid single `topic_tag` and was never updated when `64dd183` changed what that field means. Task 2's mock card will faithfully display whatever garbled value that produces ("Posts to topic: #threads #buildinpublic #ai") rather than hiding the problem, but does not fix draft generation itself — that's a pre-existing bug outside this plan's scope (the design doc's Non-goals exclude changing generation/publish logic), not something this plan should fix unilaterally. Worth a follow-up decision from Ryan.
- **Review Focus:** all five lines above are each pinned to a specific task's test (see inline annotations).
