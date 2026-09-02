# Flywheel Phase 1 — Portfolio Traffic Dashboard and Attribution Spine

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the operator one page that answers "how are my apps doing", backed by two traffic tiers and tagged short links, on a single Cloudflare Worker.

**Architecture:** The live Cloudflare Worker gains a `traffic` module: a metric-ownership guard, a D1 repository, two independent pollers (Cloudflare GraphQL Analytics, per-app `/_marketing/stats`), and a link redirect. The shared server-rendered view layer gains a Traffic page, a Products page, and a Links page, and the app shell is renamed from Threads Autoposter to Flywheel. The duplicate Express/SQLite deployment on Render is deleted, so one database and one publish loop remain.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Cloudflare Queues, wrangler 4, vitest 2, server-rendered HTML strings, hand-written inline SVG for charts. No new runtime dependency is added.

**Spec:** `docs/superpowers/specs/2026-09-01-marketing-app-design.md`

---

## Global Constraints

Copied from the spec. Every task's requirements implicitly include this section.

- **Draft only.** Never publish or schedule a post to the live `@quirky.gg` account without explicit per-post approval from the operator. Prior approval never carries to the next post. Phase 1 adds no publish path; it must not weaken the existing one.
- **Partial rename is deliberate (spec §11).** In `wrangler.jsonc`, `name` stays `threads-autoposter`, `d1_databases[0].database_name` stays `threads-autoposter`, and the queue names stay `threads-autoposter-publish` / `threads-autoposter-publish-dlq`. Renaming the Worker deploys a *second* Worker that keeps its own one-minute cron against the same D1, so both publish and the live account gets duplicate posts. Renaming also breaks the OAuth callback registered in the Meta app. **Do not "fix" this mismatch.** The `APP_NAME` var is cosmetic and does change.
- **Every schema change is additive.** New tables plus nullable columns. No renames, no drops of existing tables or columns.
- **The nine live Quirky drafts must keep working.** They are matched by the `orbit-handoff%` prefix in `drafts.generation_detail`. Do not alter that column's values.
- **D1 remote gotcha.** `wrangler d1 execute --remote --file=` fails with authentication error 10000. Use `--command "$(cat file.sql)"`.
- **A failed poll must never render as zero.** Store `last_error` per source and mark the gap on the chart. A broken integration must be visually distinct from a dead day.
- **One source failing must not block the others.**
- **Neither traffic tier may report a metric the other owns.** Cloudflare owns traffic metrics; app endpoints own product metrics. A write from the wrong tier is rejected in code.
- **Dry-run stays the default** for every new channel or publisher.
- **Post copy is never Simplified Technical English.** Threads copy stays casual. This constraint does not apply to UI labels or code comments.

---

## Prerequisites (operator action, before Task 1)

- [ ] **P1. Suspend the Render service.** In the Render dashboard, suspend or delete the service named `threads-autoposter`. It runs a full second copy of the app: its own `./data/app.sqlite` and its own 20-second publish loop (`src/index.ts` starts `WorkerService`, which calls `enqueueDueSchedules()` then `processQueue()` every `POLL_INTERVAL_MS`). Two instances writing separate SQLite files would corrupt the outcome record (spec §9.2). **The implementer must not touch the Render account.** Confirm with the operator that this is done before Task 1 Step 5.

- [ ] **P2. Create a Cloudflare API token** with `Analytics:Read` on the account, and note the zone tags for the products being tracked. Needed at Task 7. Tasks 1-6 do not need it.

---

## File Structure

**New — Worker traffic module.** Split by responsibility. Each file is independently testable.

| File | Responsibility |
|---|---|
| `worker/traffic/metrics.ts` | The metric-ownership map and its guard. Pure. No I/O. |
| `worker/traffic/repository.ts` | All D1 reads and writes for `products`, `traffic_sources`, `traffic_daily`. |
| `worker/traffic/cloudflare.ts` | Cloudflare GraphQL Analytics client. Fetch and normalize only. |
| `worker/traffic/app-endpoint.ts` | `/_marketing/stats` client. Fetch, validate, and normalize only. |
| `worker/traffic/poll.ts` | Orchestrates both pollers. Owns per-source isolation and `last_error`. |
| `worker/links.ts` | Short-code generation, link repository, redirect handling, click recording. |

**New — views.** `src/views/render.ts` is already 398 lines. New pages go in their own file rather than growing it.

| File | Responsibility |
|---|---|
| `src/views/traffic.ts` | `renderTrafficPage`, `renderProductsPage`, `renderLinksPage`, and the inline-SVG sparkline. |

**New — migrations and tests.**

| File | Responsibility |
|---|---|
| `migrations/0004_products_and_traffic.sql` | `products`, `traffic_sources`, `traffic_daily`, plus the Quirky seed row. |
| `migrations/0005_links.sql` | `links`, `link_clicks`. |
| `tests/helpers/d1.ts` | An in-process `D1Database` implementation over `node:sqlite`, for Worker tests. |
| `tests/helpers/fixtures/cloudflare-analytics.json` | Recorded Cloudflare GraphQL response. |
| `tests/helpers/fixtures/marketing-stats.json` | Recorded `/_marketing/stats` response. |
| `tests/traffic-metrics.test.ts` | Ownership-map rejection tests. |
| `tests/traffic-repository.test.ts` | Upsert, re-fetch, and gap semantics. |
| `tests/traffic-pollers.test.ts` | Contract tests for both pollers against the fixtures. |
| `tests/links.test.ts` | Short-code generation, redirect, click recording, attribution join. |
| `tests/migrations.test.ts` | Applies every migration in order and asserts the nine Quirky drafts survive. |

**Modified.**

| File | Change |
|---|---|
| `worker/types.ts` | Add `CF_API_TOKEN`, `CF_ACCOUNT_ID` to `Env`. |
| `worker/app.ts` | Add routes: `/traffic`, `/products`, `/links`, `/r/:code`. Call the poller from `scheduled()`. |
| `src/views/render.ts` | Rename to Flywheel, rewrite hero, extend nav, add traffic tiles to the dashboard, export `escapeHtml`. |
| `src/public/styles/app.css` | Add `.pill.gap`, `.sparkline`, `.table` rules. No token changes. |
| `wrangler.jsonc` | `APP_NAME` var only. |
| `package.json` | Drop Express deps and the Node server scripts. |

**Deleted — the Express half (spec §9.2, operator decision 2026-09-01).**

Verified by `grep -rn 'from "../src/' worker/`: the Worker imports only `src/lib/text.ts`, `src/lib/time.ts`, `src/types/domain.ts`, `src/ports/async-publishing.ts`, and `src/views/render.ts`. Everything below has no remaining importer once Render is gone.

`render.yaml`, `src/index.ts`, `src/app.ts`, `src/routes/`, `src/config/`, `src/db/`, `src/ports/publishing.ts`, `src/services/` (all eight files), `tests/services.test.ts`, `tests/threads-service.test.ts`.

Two notes on that list:

- **Spec §3 says `gemini-service` stays as an in-app fallback.** That capability survives. The Worker has its own `generateDraft()` at `worker/app.ts:47`, with `fallbackDraft()` when `GEMINI_API_KEY` is unset. Only the Express-only file `src/services/gemini-service.ts` is deleted. The dashboard still generates without a terminal.
- **Both existing test files test the deleted stack.** `tests/services.test.ts` imports `createDatabase`, `initializeSchema`, and five `src/services/*` classes. `tests/threads-service.test.ts` imports `src/services/threads-service.ts`. Task 1 replaces that coverage against the Worker *before* Task 2 deletes anything.

---

## Task 0: Commit the Cloudflare migration as a baseline

Nothing else starts until the live deployment is in git (spec §9.1). 17 untracked files plus 13 modified tracked files are one logical change: the port extraction that made the Worker possible, plus the Worker itself.

**Files:**
- Commit only. No source edits.

**Interfaces:**
- Consumes: nothing.
- Produces: a clean working tree and a branch that later tasks build on.

- [ ] **Step 1: Create the working branch**

`main` must not move. `render.yaml` still has `autoDeploy: true`, so a push to `main` before Task 2 would redeploy the stale Express app.

```bash
git checkout -b phase-1-traffic
```

- [ ] **Step 2: Confirm the untracked set is what you expect**

```bash
git status --porcelain
```

Expected: 13 ` M` lines, and `??` for `.claude/`, `docs/cloudflare-migration-plan.md`, `migrations/`, `src/lib/oauth.ts`, `src/ports/`, `src/services/sqlite-publish-job-repository.ts`, `tests/services.test.ts`, `tests/threads-service.test.ts`, `vitest.config.ts`, `worker/`, `wrangler.jsonc`.

- [ ] **Step 3: Verify the checked-in state builds and the tests pass**

```bash
npm run worker:check && npm test
```

Expected: no type errors, all tests pass. If they do not pass, stop and report. Committing a broken baseline makes every later bisect useless.

- [ ] **Step 4: Stage and commit**

`.claude/` is included: phase 4 puts the skill pack in `.claude/skills/`, so the directory is tracked from the start.

```bash
git add -A
git commit -m "$(cat <<'MSG'
chore: commit the live Cloudflare Worker deployment

The Worker, D1 migrations, and the async port extraction have been running
the live campaign while untracked. Bring them into git unchanged before any
phase 1 work, per spec section 9.1.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

- [ ] **Step 5: Verify the tree is clean**

```bash
git status --porcelain
```

Expected: no output.

---

## Task 1: Replace the Express test coverage with Worker tests

Task 2 deletes both existing test files. Add equivalent Worker-side coverage first, so the deletion never crosses a moment with no tests.

**Files:**
- Create: `tests/helpers/d1.ts`
- Create: `tests/migrations.test.ts`
- Test: both of the above

**Interfaces:**
- Consumes: `D1Database`, `D1PreparedStatement`, `D1Result` from `worker/types.ts`.
- Produces: `createTestD1(): TestD1` where `TestD1 = D1Database & { exec(sql: string): void; close(): void }`. Every later test task uses this.

- [ ] **Step 1: Write the failing test for the D1 fake**

Create `tests/helpers/d1.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createTestD1 } from "./d1.js";

describe("test D1 adapter", () => {
  it("round-trips a bound insert and select", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)");

    await db.prepare("INSERT INTO t (id, n) VALUES (?, ?)").bind("a", 1).run();
    const row = await db.prepare("SELECT n FROM t WHERE id = ?").bind("a").first<{ n: number }>();

    expect(row).toEqual({ n: 1 });
  });

  it("returns null from first() when nothing matches", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    expect(await db.prepare("SELECT id FROM t WHERE id = ?").bind("missing").first()).toBeNull();
  });

  it("reports changes from run()", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    await db.prepare("INSERT INTO t (id) VALUES (?)").bind("a").run();
    const result = await db.prepare("DELETE FROM t WHERE id = ?").bind("a").run();
    expect(result.meta?.changes).toBe(1);
  });

  it("rebinding a statement does not leak values between calls", async () => {
    const db = createTestD1();
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)");
    const insert = db.prepare("INSERT INTO t (id) VALUES (?)");
    await insert.bind("a").run();
    await insert.bind("b").run();
    const all = await db.prepare("SELECT id FROM t ORDER BY id").all<{ id: string }>();
    expect(all.results.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run tests/helpers/d1.test.ts
```

Expected: FAIL — cannot resolve `./d1.js`.

- [ ] **Step 3: Implement the D1 fake**

`node:sqlite` is a Node 22 built-in and is already externalized in `vitest.config.ts`. Load it with `createRequire`, the same way the deleted `src/db/database.ts` did.

Create `tests/helpers/d1.ts`:

```ts
import { createRequire } from "node:module";
import type { D1Database, D1PreparedStatement, D1Result } from "../../worker/types.js";

interface SqliteStatement {
  all(...parameters: unknown[]): unknown[];
  get(...parameters: unknown[]): unknown;
  run(...parameters: unknown[]): { changes?: number | bigint };
}

interface SqliteDatabase {
  exec(statement: string): void;
  prepare(statement: string): SqliteStatement;
  close(): void;
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => SqliteDatabase;
};

export type TestD1 = D1Database & { exec(sql: string): void; close(): void };

class FakeStatement implements D1PreparedStatement {
  constructor(
    private readonly statement: SqliteStatement,
    private readonly values: unknown[] = []
  ) {}

  // Returns a new instance so a reused prepared statement never inherits
  // the previous call's bindings.
  bind(...values: unknown[]): D1PreparedStatement {
    return new FakeStatement(this.statement, values);
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return { results: this.statement.all(...this.values) as T[] };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (this.statement.get(...this.values) as T | undefined) ?? null;
  }

  async run(): Promise<D1Result> {
    const meta = this.statement.run(...this.values);
    return { results: [], meta: { changes: Number(meta.changes ?? 0) } };
  }
}

export function createTestD1(): TestD1 {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON;");

  return {
    exec: (sql: string) => database.exec(sql),
    close: () => database.close(),
    prepare: (sql: string) => new FakeStatement(database.prepare(sql)),
    batch: async (statements: D1PreparedStatement[]): Promise<D1Result[]> => {
      const results: D1Result[] = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    }
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run tests/helpers/d1.test.ts
```

Expected: 4 passed.

- [ ] **Step 5: Write the failing migration test**

This is spec §10's "migration test against a copy of the live D1 schema, asserting the nine drafts survive". It is written now, before any new migration exists, so later tasks inherit the guard.

Create `tests/migrations.test.ts`:

```ts
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestD1, type TestD1 } from "./helpers/d1.js";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "migrations");

export function applyAllMigrations(db: TestD1): string[] {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  return files;
}

describe("migrations", () => {
  it("applies every migration in order without error", () => {
    const db = createTestD1();
    const files = applyAllMigrations(db);
    expect(files[0]).toBe("0001_initial.sql");
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the nine live Quirky drafts addressable by their orbit-handoff prefix", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%'")
      .first<{ n: number }>();

    // 0002 seeds 9 English plus 9 HK Cantonese drafts under that prefix.
    expect(row?.n).toBe(18);
  });

  it("leaves every seeded draft publishable, meaning it still has a body", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%' AND (body IS NULL OR body = '')"
      )
      .first<{ n: number }>();

    expect(row?.n).toBe(0);
  });
});
```

- [ ] **Step 6: Run it**

```bash
npx vitest run tests/migrations.test.ts
```

Expected: PASS. If the draft count assertion fails, read `migrations/0002_orbit_drafts.sql`, count the `INSERT INTO drafts` lines, and correct the expected number to that count. Do not change the migration.

- [ ] **Step 7: Commit**

```bash
git add tests/helpers/d1.ts tests/helpers/d1.test.ts tests/migrations.test.ts
git commit -m "$(cat <<'MSG'
test: add a D1 test adapter and a migration guard

Worker tests need an in-process D1. The migration test locks in the promise
that the nine live Quirky drafts survive every future schema change.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 2: Retire Render and delete the Express half

**Files:**
- Delete: `render.yaml`, `src/index.ts`, `src/app.ts`, `src/routes/`, `src/config/`, `src/db/`, `src/ports/publishing.ts`, `src/services/`, `tests/services.test.ts`, `tests/threads-service.test.ts`
- Modify: `package.json`, `vitest.config.ts`, `tsconfig.json`

**Interfaces:**
- Consumes: the Task 1 test suite, which must stay green across the deletion.
- Produces: a repository with exactly one runtime. `src/` keeps only `lib/`, `types/`, `ports/async-publishing.ts`, `views/`, and `public/`.

- [ ] **Step 1: Confirm the operator has suspended Render**

Ask the operator directly and wait for the answer. Do not proceed on assumption, and do not access the Render account. If the service is still live, deleting `render.yaml` leaves an orphan instance running its old build against its own SQLite file.

- [ ] **Step 2: Re-verify no surviving file imports anything on the delete list**

```bash
grep -rn 'from "\.\./src/' worker/
```

Expected exactly these five targets, and nothing else: `src/lib/time.js`, `src/lib/text.js`, `src/types/domain.js`, `src/ports/async-publishing.js`, `src/views/render.js`.

If any other path appears, stop. That file is load-bearing and must be moved, not deleted.

- [ ] **Step 3: Delete**

```bash
git rm -r --quiet \
  render.yaml \
  src/index.ts \
  src/app.ts \
  src/routes \
  src/config \
  src/db \
  src/ports/publishing.ts \
  src/services \
  tests/services.test.ts \
  tests/threads-service.test.ts
```

Note: `src/lib/oauth.ts` is deliberately **not** deleted here. Check it first in Step 4.

- [ ] **Step 4: Resolve `src/lib/oauth.ts`**

```bash
grep -rn "lib/oauth" worker/ src/
```

If nothing outside the deleted tree imports it, delete it too:

```bash
git rm --quiet src/lib/oauth.ts
```

If the Worker does import it, leave it. Record which happened in the commit message.

- [ ] **Step 5: Strip the Node-server scripts and Express dependencies**

Edit `package.json`. Remove the `dev`, `build`, `start`, and `check` scripts, and remove `express`, `dotenv`, `@types/express`, and `tsx`. Keep `test`, `worker:check`, `worker:dev`, `worker:deploy`. `dayjs` and `zod` stay only if the Worker still imports them — check with `grep -rn "dayjs\|zod" worker/ src/` and drop whichever is unused.

Resulting `scripts` block:

```json
  "scripts": {
    "test": "vitest run",
    "check": "tsc --noEmit -p worker/tsconfig.json",
    "worker:check": "tsc --noEmit -p worker/tsconfig.json",
    "worker:dev": "wrangler dev",
    "worker:deploy": "wrangler deploy"
  },
```

Also update `description` from the Threads-autoposter wording to: `"Marketing system for a portfolio of apps: traffic, promotion, and measurement."`

- [ ] **Step 6: Remove the now-dead root tsconfig target**

The root `tsconfig.json` compiled `src/` for Node. Delete it if `worker/tsconfig.json` is now the only build target:

```bash
git rm --quiet tsconfig.json
```

If anything still references it (`grep -rn "tsconfig.json" package.json .github/`), update those references to `worker/tsconfig.json` instead of deleting.

- [ ] **Step 7: Run the full suite and the type check**

```bash
npm install && npm run worker:check && npm test
```

Expected: no type errors, and the Task 1 tests pass. `node_modules` shrinks because Express is gone.

- [ ] **Step 8: Verify the Worker still starts**

```bash
npx wrangler dev --local --port 8788 &
sleep 6 && curl -s localhost:8788/healthz && kill %1
```

Expected: `{"ok":true,...}`.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "$(cat <<'MSG'
chore: retire Render and delete the Express half

Render ran a full second copy of the app, with its own SQLite file and its
own 20-second publish loop against the live account. Spec section 9.2
requires one instance before the first new table. The Worker keeps every
capability: draft generation lives at worker/app.ts generateDraft().

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 3: The metric-ownership map

Spec §6: "Neither tier reports a metric the other owns. A metric-ownership map in code rejects a write from the wrong tier. Without it the dashboard shows two different visitor counts and stops being believed."

Pure logic, no I/O. Written before the repository so the repository can depend on it.

**Files:**
- Create: `worker/traffic/metrics.ts`
- Test: `tests/traffic-metrics.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type TrafficTier = "cloudflare_zone" | "app_endpoint"`
  - `type CloudflareMetric = "pageviews" | "unique_visitors" | "requests"`
  - `type AppMetric = "signups" | "plays" | "sessions" | "returning_users"`
  - `type TrafficMetric = CloudflareMetric | AppMetric`
  - `const CLOUDFLARE_METRICS: readonly CloudflareMetric[]`
  - `const APP_METRICS: readonly AppMetric[]`
  - `function ownerOf(metric: string): TrafficTier | null`
  - `function assertMetricOwnership(metric: string, tier: TrafficTier): asserts metric is TrafficMetric` — throws `MetricOwnershipError`
  - `class MetricOwnershipError extends Error`

- [ ] **Step 1: Write the failing test**

Create `tests/traffic-metrics.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  APP_METRICS,
  CLOUDFLARE_METRICS,
  MetricOwnershipError,
  assertMetricOwnership,
  ownerOf
} from "../worker/traffic/metrics.js";

describe("metric ownership", () => {
  it("assigns every traffic metric to the Cloudflare tier", () => {
    for (const metric of CLOUDFLARE_METRICS) {
      expect(ownerOf(metric)).toBe("cloudflare_zone");
    }
  });

  it("assigns every product metric to the app-endpoint tier", () => {
    for (const metric of APP_METRICS) {
      expect(ownerOf(metric)).toBe("app_endpoint");
    }
  });

  it("returns null for a metric no tier owns", () => {
    expect(ownerOf("bounce_rate")).toBeNull();
  });

  it("accepts a write from the owning tier", () => {
    expect(() => assertMetricOwnership("pageviews", "cloudflare_zone")).not.toThrow();
    expect(() => assertMetricOwnership("signups", "app_endpoint")).not.toThrow();
  });

  it("rejects an app endpoint reporting a Cloudflare-owned metric", () => {
    expect(() => assertMetricOwnership("unique_visitors", "app_endpoint")).toThrow(MetricOwnershipError);
  });

  it("rejects Cloudflare reporting an app-owned metric", () => {
    expect(() => assertMetricOwnership("signups", "cloudflare_zone")).toThrow(MetricOwnershipError);
  });

  it("rejects an unknown metric from either tier", () => {
    expect(() => assertMetricOwnership("bounce_rate", "cloudflare_zone")).toThrow(MetricOwnershipError);
    expect(() => assertMetricOwnership("bounce_rate", "app_endpoint")).toThrow(MetricOwnershipError);
  });

  it("names the metric and both tiers in the error message", () => {
    expect(() => assertMetricOwnership("signups", "cloudflare_zone")).toThrow(
      /signups.*app_endpoint.*cloudflare_zone/
    );
  });

  it("shares no metric between the two tiers", () => {
    const overlap = CLOUDFLARE_METRICS.filter((m) => (APP_METRICS as readonly string[]).includes(m));
    expect(overlap).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run tests/traffic-metrics.test.ts
```

Expected: FAIL — cannot resolve `../worker/traffic/metrics.js`.

- [ ] **Step 3: Implement**

Create `worker/traffic/metrics.ts`:

```ts
export type TrafficTier = "cloudflare_zone" | "app_endpoint";

// Cloudflare sees requests to a zone. It cannot see what a request meant.
// "visits" is deliberately absent: the zone analytics API reports requests,
// page views, and unique visitors. Publishing a "visits" number Cloudflare
// never produced would be an invented metric.
export type CloudflareMetric = "pageviews" | "unique_visitors" | "requests";

// Only the app knows a game was played or an account was created.
export type AppMetric = "signups" | "plays" | "sessions" | "returning_users";

export type TrafficMetric = CloudflareMetric | AppMetric;

export const CLOUDFLARE_METRICS: readonly CloudflareMetric[] = [
  "pageviews",
  "unique_visitors",
  "requests"
];

export const APP_METRICS: readonly AppMetric[] = [
  "signups",
  "plays",
  "sessions",
  "returning_users"
];

export class MetricOwnershipError extends Error {
  constructor(
    readonly metric: string,
    readonly attemptedTier: TrafficTier,
    readonly owningTier: TrafficTier | null
  ) {
    super(
      owningTier === null
        ? `Metric "${metric}" is owned by no tier, so ${attemptedTier} may not write it.`
        : `Metric "${metric}" is owned by ${owningTier}, so ${attemptedTier} may not write it.`
    );
    this.name = "MetricOwnershipError";
  }
}

export function ownerOf(metric: string): TrafficTier | null {
  if ((CLOUDFLARE_METRICS as readonly string[]).includes(metric)) return "cloudflare_zone";
  if ((APP_METRICS as readonly string[]).includes(metric)) return "app_endpoint";
  return null;
}

export function assertMetricOwnership(
  metric: string,
  tier: TrafficTier
): asserts metric is TrafficMetric {
  const owner = ownerOf(metric);
  if (owner !== tier) {
    throw new MetricOwnershipError(metric, tier, owner);
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run tests/traffic-metrics.test.ts && npm run worker:check
```

Expected: 9 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add worker/traffic/metrics.ts tests/traffic-metrics.test.ts
git commit -m "$(cat <<'MSG'
feat: add the traffic metric-ownership map

Each tier owns a disjoint metric set. A write from the wrong tier throws,
so the dashboard can never show two different visitor counts.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 4: Migration 0004 — products, traffic_sources, traffic_daily

**Files:**
- Create: `migrations/0004_products_and_traffic.sql`
- Test: `tests/migrations.test.ts` (extend)

**Interfaces:**
- Consumes: the `applyAllMigrations` helper from Task 1.
- Produces: tables `products`, `traffic_sources`, `traffic_daily`, and one seeded `products` row with `slug = 'quirky'`.

- [ ] **Step 1: Write the failing test**

Append to `tests/migrations.test.ts`, inside the existing `describe("migrations", ...)` block:

```ts
  it("creates the phase 1 traffic tables", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all<{ name: string }>();
    const names = tables.results.map((t) => t.name);

    expect(names).toContain("products");
    expect(names).toContain("traffic_sources");
    expect(names).toContain("traffic_daily");
  });

  it("seeds the Quirky product row", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const row = await db
      .prepare("SELECT slug, name, url, status FROM products WHERE slug = ?")
      .bind("quirky")
      .first<{ slug: string; name: string; url: string; status: string }>();

    expect(row?.name).toBe("Quirky");
    expect(row?.url).toBe("https://quirky.gg");
    expect(row?.status).toBe("active");
  });

  it("keeps geo_signals, because its data is not migrated yet", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const row = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='geo_signals'")
      .first<{ name: string }>();
    expect(row?.name).toBe("geo_signals");
  });

  it("enforces one row per product, date, and metric", async () => {
    const db = createTestD1();
    applyAllMigrations(db);
    const productId = (
      await db.prepare("SELECT id FROM products WHERE slug='quirky'").first<{ id: string }>()
    )?.id as string;

    const insert =
      "INSERT INTO traffic_daily (product_id, date, metric, value, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)";
    await db.prepare(insert).bind(productId, "2026-08-31", "pageviews", 10, "cloudflare_zone", "t").run();

    await expect(
      db.prepare(insert).bind(productId, "2026-08-31", "pageviews", 99, "cloudflare_zone", "t").run()
    ).rejects.toThrow();
  });

  it("re-running 0004 is safe", () => {
    const db = createTestD1();
    applyAllMigrations(db);
    expect(() => applyAllMigrations(db)).not.toThrow();
  });
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run tests/migrations.test.ts
```

Expected: FAIL — `no such table: products`.

- [ ] **Step 3: Write the migration**

`geo_signals` is kept (spec §5: "Keep `geo_signals` until its data is migrated"). Its backfill into `traffic_daily` is out of phase 1 scope.

Create `migrations/0004_products_and_traffic.sql`:

```sql
-- Phase 1: the products registry and the two-tier traffic store.
-- Additive only. Nothing existing is renamed or dropped.
-- Apply: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0004_products_and_traffic.sql)"
--   (--file= fails with authentication error 10000; see spec section 9.)

CREATE TABLE IF NOT EXISTS products (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  positioning TEXT NOT NULL DEFAULT '',
  icp         TEXT NOT NULL DEFAULT '',
  locales     TEXT NOT NULL DEFAULT '',
  asset_path  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- kind decides which poller reads this row, and which metrics it may write.
-- config_json holds the tier-specific settings:
--   cloudflare_zone -> { "zoneTag": "..." }
--   app_endpoint    -> { "statsUrl": "https://quirky.gg/_marketing/stats", "tokenVar": "QUIRKY_STATS_TOKEN" }
CREATE TABLE IF NOT EXISTS traffic_sources (
  id             TEXT PRIMARY KEY,
  product_id     TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('cloudflare_zone','app_endpoint')),
  label          TEXT NOT NULL DEFAULT '',
  config_json    TEXT NOT NULL DEFAULT '{}',
  is_active      INTEGER NOT NULL DEFAULT 1,
  last_polled_at TEXT,
  last_error     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_traffic_sources_product ON traffic_sources(product_id, is_active);

-- Daily rollups. Stored in D1 so history outlives Cloudflare's free-plan
-- retention of roughly one month.
-- The primary key is what makes the hourly re-fetch of today and yesterday an
-- upsert rather than a duplicate.
CREATE TABLE IF NOT EXISTS traffic_daily (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  metric     TEXT NOT NULL,
  value      INTEGER NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('cloudflare_zone','app_endpoint')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (product_id, date, metric)
);

CREATE INDEX IF NOT EXISTS idx_traffic_daily_lookup ON traffic_daily(product_id, date DESC);

-- Seed. Registry scope is Quirky only at first; the schema is built for many.
INSERT OR IGNORE INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
VALUES (
  'prod_quirky',
  'quirky',
  'Quirky',
  'https://quirky.gg',
  'active',
  'A hub of daily browser mini-games. No download, no signup, one streak across all of them.',
  'Casual puzzle players who want a two-minute daily habit.',
  'en,yue',
  'quirky-promo/',
  '2026-09-01T00:00:00.000Z',
  '2026-09-01T00:00:00.000Z'
);
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run tests/migrations.test.ts
```

Expected: all pass, including the duplicate-key rejection.

- [ ] **Step 5: Apply to the live D1**

```bash
npx wrangler d1 execute threads-autoposter --remote \
  --command "$(cat migrations/0004_products_and_traffic.sql)"
```

Note the database name is `threads-autoposter`. That is correct and deliberate — see Global Constraints.

Verify:

```bash
npx wrangler d1 execute threads-autoposter --remote \
  --command "SELECT slug, name FROM products"
```

Expected: one row, `quirky | Quirky`.

- [ ] **Step 6: Commit**

```bash
git add migrations/0004_products_and_traffic.sql tests/migrations.test.ts
git commit -m "$(cat <<'MSG'
feat: add products, traffic_sources, and traffic_daily

Additive migration. traffic_daily's primary key on (product_id, date, metric)
is what makes the hourly re-fetch of today and yesterday an upsert.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 5: The traffic repository

**Files:**
- Create: `worker/traffic/repository.ts`
- Test: `tests/traffic-repository.test.ts`

**Interfaces:**
- Consumes: `D1Database` from `worker/types.ts`; `TrafficTier`, `assertMetricOwnership` from `worker/traffic/metrics.ts`.
- Produces:

```ts
export interface Product {
  id: string; slug: string; name: string; url: string;
  status: "active" | "paused" | "archived";
  positioning: string; icp: string; locales: string; assetPath: string;
}
export interface TrafficSource {
  id: string; productId: string; kind: TrafficTier; label: string;
  config: Record<string, string>; isActive: boolean;
  lastPolledAt: string | null; lastError: string | null;
}
export interface DailyPoint { date: string; metric: string; value: number; source: TrafficTier }
export class TrafficRepository {
  constructor(db: D1Database)
  listProducts(): Promise<Product[]>
  getProductBySlug(slug: string): Promise<Product | null>
  listActiveSources(): Promise<TrafficSource[]>
  recordSourceSuccess(sourceId: string, at: string): Promise<void>
  recordSourceFailure(sourceId: string, at: string, message: string): Promise<void>
  upsertDaily(productId: string, points: DailyPoint[]): Promise<number>
  listDaily(productId: string, sinceDate: string): Promise<DailyPoint[]>
  seriesFor(productId: string, metric: string, sinceDate: string): Promise<Array<{ date: string; value: number | null }>>
}
```

`seriesFor` returns `value: null` for a date with no row. That null is the gap the chart must mark, and is why a failed poll never renders as zero.

- [ ] **Step 1: Write the failing test**

Create `tests/traffic-repository.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { MetricOwnershipError } from "../worker/traffic/metrics.js";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./migrations.test.js";

let db: TestD1;
let repo: TrafficRepository;

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  repo = new TrafficRepository(db);
});

describe("TrafficRepository", () => {
  it("lists the seeded product", async () => {
    const products = await repo.listProducts();
    expect(products.map((p) => p.slug)).toEqual(["quirky"]);
    expect(products[0].name).toBe("Quirky");
  });

  it("finds a product by slug and returns null for an unknown one", async () => {
    expect((await repo.getProductBySlug("quirky"))?.id).toBe("prod_quirky");
    expect(await repo.getProductBySlug("nope")).toBeNull();
  });

  it("upserts a daily point and overwrites it on re-fetch", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" }
    ]);
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 137, source: "cloudflare_zone" }
    ]);

    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe(137);
  });

  it("rejects a point whose metric the writing tier does not own", async () => {
    await expect(
      repo.upsertDaily("prod_quirky", [
        { date: "2026-08-31", metric: "signups", value: 5, source: "cloudflare_zone" }
      ])
    ).rejects.toThrow(MetricOwnershipError);
  });

  it("writes nothing at all when one point in the batch is rejected", async () => {
    await expect(
      repo.upsertDaily("prod_quirky", [
        { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" },
        { date: "2026-08-31", metric: "signups", value: 5, source: "cloudflare_zone" }
      ])
    ).rejects.toThrow(MetricOwnershipError);

    expect(await repo.listDaily("prod_quirky", "2026-08-01")).toEqual([]);
  });

  it("lets both tiers write their own metrics for the same product and date", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-31", metric: "pageviews", value: 100, source: "cloudflare_zone" },
      { date: "2026-08-31", metric: "plays", value: 42, source: "app_endpoint" }
    ]);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual(["pageviews", "plays"]);
  });

  it("returns null, not zero, for a date with no row", async () => {
    await repo.upsertDaily("prod_quirky", [
      { date: "2026-08-29", metric: "pageviews", value: 10, source: "cloudflare_zone" },
      { date: "2026-08-31", metric: "pageviews", value: 30, source: "cloudflare_zone" }
    ]);

    const series = await repo.seriesFor("prod_quirky", "pageviews", "2026-08-29");
    const gap = series.find((point) => point.date === "2026-08-30");
    expect(gap).toBeDefined();
    expect(gap?.value).toBeNull();
  });

  it("records a source failure without clearing the last success time", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{}',1,'t','t')`);

    await repo.recordSourceSuccess("src_a", "2026-08-31T10:00:00.000Z");
    await repo.recordSourceFailure("src_a", "2026-08-31T11:00:00.000Z", "HTTP 503");

    const sources = await repo.listActiveSources();
    expect(sources[0].lastError).toBe("HTTP 503");
    expect(sources[0].lastPolledAt).toBe("2026-08-31T10:00:00.000Z");
  });

  it("clears last_error on the next success", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{}',1,'t','t')`);

    await repo.recordSourceFailure("src_a", "2026-08-31T11:00:00.000Z", "HTTP 503");
    await repo.recordSourceSuccess("src_a", "2026-08-31T12:00:00.000Z");

    expect((await repo.listActiveSources())[0].lastError).toBeNull();
  });

  it("omits inactive sources", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_off','prod_quirky','app_endpoint','api','{}',0,'t','t')`);
    expect(await repo.listActiveSources()).toEqual([]);
  });

  it("parses config_json into an object", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_a','prod_quirky','cloudflare_zone','zone','{"zoneTag":"abc123"}',1,'t','t')`);
    expect((await repo.listActiveSources())[0].config.zoneTag).toBe("abc123");
  });

  it("treats malformed config_json as empty rather than throwing", async () => {
    db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
             VALUES ('src_bad','prod_quirky','cloudflare_zone','zone','not json',1,'t','t')`);
    expect((await repo.listActiveSources())[0].config).toEqual({});
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run tests/traffic-repository.test.ts
```

Expected: FAIL — cannot resolve `../worker/traffic/repository.js`.

- [ ] **Step 3: Implement**

Create `worker/traffic/repository.ts`:

```ts
import type { D1Database } from "../types.js";
import { assertMetricOwnership, type TrafficTier } from "./metrics.js";

export interface Product {
  id: string;
  slug: string;
  name: string;
  url: string;
  status: "active" | "paused" | "archived";
  positioning: string;
  icp: string;
  locales: string;
  assetPath: string;
}

export interface TrafficSource {
  id: string;
  productId: string;
  kind: TrafficTier;
  label: string;
  config: Record<string, string>;
  isActive: boolean;
  lastPolledAt: string | null;
  lastError: string | null;
}

export interface DailyPoint {
  date: string;
  metric: string;
  value: number;
  source: TrafficTier;
}

function mapProduct(row: Record<string, unknown>): Product {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    url: String(row.url),
    status: String(row.status) as Product["status"],
    positioning: String(row.positioning ?? ""),
    icp: String(row.icp ?? ""),
    locales: String(row.locales ?? ""),
    assetPath: String(row.asset_path ?? "")
  };
}

function parseConfig(raw: unknown): Record<string, string> {
  try {
    const parsed = JSON.parse(String(raw ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    // A hand-edited row must not take the whole poll down.
    return {};
  }
}

function mapSource(row: Record<string, unknown>): TrafficSource {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    kind: String(row.kind) as TrafficTier,
    label: String(row.label ?? ""),
    config: parseConfig(row.config_json),
    isActive: Number(row.is_active) === 1,
    lastPolledAt: row.last_polled_at ? String(row.last_polled_at) : null,
    lastError: row.last_error ? String(row.last_error) : null
  };
}

function eachDate(fromDate: string, toDate: string): string[] {
  const dates: string[] = [];
  for (let t = Date.parse(`${fromDate}T00:00:00Z`); t <= Date.parse(`${toDate}T00:00:00Z`); t += 86400000) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

export class TrafficRepository {
  constructor(private readonly db: D1Database) {}

  async listProducts(): Promise<Product[]> {
    const rows = await this.db
      .prepare("SELECT * FROM products ORDER BY status = 'active' DESC, name")
      .all();
    return rows.results.map(mapProduct);
  }

  async getProductBySlug(slug: string): Promise<Product | null> {
    const row = await this.db.prepare("SELECT * FROM products WHERE slug = ?").bind(slug).first();
    return row ? mapProduct(row) : null;
  }

  async listActiveSources(): Promise<TrafficSource[]> {
    const rows = await this.db
      .prepare("SELECT * FROM traffic_sources WHERE is_active = 1 ORDER BY product_id, kind")
      .all();
    return rows.results.map(mapSource);
  }

  async recordSourceSuccess(sourceId: string, at: string): Promise<void> {
    await this.db
      .prepare("UPDATE traffic_sources SET last_polled_at = ?, last_error = NULL, updated_at = ? WHERE id = ?")
      .bind(at, at, sourceId)
      .run();
  }

  // last_polled_at is deliberately not touched. It means "last time this source
  // returned data", so the dashboard can say how stale a failing source is.
  async recordSourceFailure(sourceId: string, at: string, message: string): Promise<void> {
    await this.db
      .prepare("UPDATE traffic_sources SET last_error = ?, updated_at = ? WHERE id = ?")
      .bind(message.slice(0, 500), at, sourceId)
      .run();
  }

  async upsertDaily(productId: string, points: DailyPoint[]): Promise<number> {
    // Validate the whole batch before writing any of it, so a rejected point
    // never leaves a half-applied day behind.
    for (const point of points) {
      assertMetricOwnership(point.metric, point.source);
    }

    const now = new Date().toISOString();
    const statements = points.map((point) =>
      this.db
        .prepare(
          `INSERT INTO traffic_daily (product_id, date, metric, value, source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(product_id, date, metric)
           DO UPDATE SET value = excluded.value, source = excluded.source, updated_at = excluded.updated_at`
        )
        .bind(productId, point.date, point.metric, point.value, point.source, now)
    );

    if (statements.length > 0) {
      await this.db.batch(statements);
    }
    return statements.length;
  }

  async listDaily(productId: string, sinceDate: string): Promise<DailyPoint[]> {
    const rows = await this.db
      .prepare(
        "SELECT date, metric, value, source FROM traffic_daily WHERE product_id = ? AND date >= ? ORDER BY date, metric"
      )
      .bind(productId, sinceDate)
      .all();

    return rows.results.map((row) => ({
      date: String(row.date),
      metric: String(row.metric),
      value: Number(row.value),
      source: String(row.source) as TrafficTier
    }));
  }

  // Returns one entry per calendar day from sinceDate to today, with a null
  // value where no row exists. The null is the gap the chart marks; rendering
  // it as zero would make a broken poller look like a dead day.
  async seriesFor(
    productId: string,
    metric: string,
    sinceDate: string
  ): Promise<Array<{ date: string; value: number | null }>> {
    const rows = await this.db
      .prepare(
        "SELECT date, value FROM traffic_daily WHERE product_id = ? AND metric = ? AND date >= ? ORDER BY date"
      )
      .bind(productId, metric, sinceDate)
      .all();

    const byDate = new Map(rows.results.map((row) => [String(row.date), Number(row.value)]));
    const today = new Date().toISOString().slice(0, 10);
    return eachDate(sinceDate, today).map((date) => ({ date, value: byDate.get(date) ?? null }));
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
npx vitest run tests/traffic-repository.test.ts && npm run worker:check
```

Expected: 12 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add worker/traffic/repository.ts tests/traffic-repository.test.ts
git commit -m "$(cat <<'MSG'
feat: add the traffic repository

Batch validation runs before any write, so a wrong-tier metric cannot leave
a half-applied day. seriesFor returns null for a missing date, which is what
keeps a failed poll visually distinct from a dead day.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 6: Both pollers, against recorded fixtures

Spec §10: "Contract tests for both pollers against recorded fixtures, so a Cloudflare GraphQL shape change fails a test instead of silently zeroing a chart."

Both clients fetch and normalize. Neither writes to D1 and neither catches its own errors — Task 7 owns isolation and persistence.

**Files:**
- Create: `worker/traffic/cloudflare.ts`, `worker/traffic/app-endpoint.ts`
- Create: `tests/helpers/fixtures/cloudflare-analytics.json`, `tests/helpers/fixtures/marketing-stats.json`
- Test: `tests/traffic-pollers.test.ts`

**Interfaces:**
- Consumes: `DailyPoint` from `worker/traffic/repository.ts`.
- Produces:
  - `type FetchLike = (input: string, init?: RequestInit) => Promise<Response>`
  - `fetchCloudflareDaily(options: { zoneTag: string; apiToken: string; since: string; until: string; fetchImpl?: FetchLike }): Promise<DailyPoint[]>`
  - `fetchAppEndpointDaily(options: { statsUrl: string; token: string; since: string; fetchImpl?: FetchLike }): Promise<{ points: DailyPoint[]; byAttribution: AttributionRow[] }>`
  - `interface AttributionRow { date: string; code: string; metric: string; value: number }`

**A note the implementer must act on.** The Cloudflare GraphQL field set below is written from the documented `httpRequests1dGroups` schema. Before trusting the fixture, run one live query with the real token and replace `tests/helpers/fixtures/cloudflare-analytics.json` with the actual response body. If the live shape differs, fix `cloudflare.ts` to match it and keep the test. A fixture invented rather than recorded defeats the point of a contract test.

- [ ] **Step 1: Record the Cloudflare fixture**

With the token from prerequisite P2 and a real zone tag:

```bash
curl -s https://api.cloudflare.com/client/v4/graphql \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"query":"query($zoneTag:String!,$since:Date!,$until:Date!){viewer{zones(filter:{zoneTag:$zoneTag}){httpRequests1dGroups(limit:60,filter:{date_geq:$since,date_leq:$until}){dimensions{date} sum{pageViews requests} uniq{uniques}}}}}","variables":{"zoneTag":"YOUR_ZONE_TAG","since":"2026-08-25","until":"2026-08-31"}}' \
  | tee tests/helpers/fixtures/cloudflare-analytics.json | head -40
```

If the token is not yet available, write the fixture below by hand, and open a follow-up to re-record it. Mark the test `it.todo` rather than asserting on invented data.

Expected recorded shape:

```json
{
  "data": {
    "viewer": {
      "zones": [
        {
          "httpRequests1dGroups": [
            { "dimensions": { "date": "2026-08-30" }, "sum": { "pageViews": 412, "requests": 1580 }, "uniq": { "uniques": 233 } },
            { "dimensions": { "date": "2026-08-31" }, "sum": { "pageViews": 508, "requests": 1902 }, "uniq": { "uniques": 291 } }
          ]
        }
      ]
    },
    "errors": null
  }
}
```

- [ ] **Step 2: Write the app-endpoint fixture**

This one is a contract this project defines, so writing it by hand is correct. It is the exact shape from spec §6.

Create `tests/helpers/fixtures/marketing-stats.json`:

```json
{
  "product": "quirky",
  "days": [
    {
      "date": "2026-08-30",
      "metrics": { "signups": 9, "plays": 288 },
      "by_attribution": { "mkt_a1b2c3": { "signups": 2 } }
    },
    {
      "date": "2026-08-31",
      "metrics": { "signups": 12, "plays": 340 },
      "by_attribution": { "mkt_a1b2c3": { "signups": 3 }, "mkt_d4e5f6": { "signups": 1 } }
    }
  ]
}
```

- [ ] **Step 3: Write the failing tests**

Create `tests/traffic-pollers.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fetchAppEndpointDaily } from "../worker/traffic/app-endpoint.js";
import { fetchCloudflareDaily } from "../worker/traffic/cloudflare.js";

const FIXTURES = join(import.meta.dirname, "helpers", "fixtures");
const readFixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));

function respondWith(payload: unknown, status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } })
  ) as unknown as typeof fetch;
}

describe("Cloudflare zone poller", () => {
  const options = {
    zoneTag: "zone-abc",
    apiToken: "token-123",
    since: "2026-08-30",
    until: "2026-08-31"
  };

  it("maps the recorded response onto Cloudflare-owned metrics only", async () => {
    const points = await fetchCloudflareDaily({
      ...options,
      fetchImpl: respondWith(readFixture("cloudflare-analytics.json"))
    });

    expect(points).toContainEqual({ date: "2026-08-31", metric: "pageviews", value: 508, source: "cloudflare_zone" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "unique_visitors", value: 291, source: "cloudflare_zone" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "requests", value: 1902, source: "cloudflare_zone" });
    expect(points.every((p) => p.source === "cloudflare_zone")).toBe(true);
    expect(points.some((p) => p.metric === "signups")).toBe(false);
  });

  it("sends the bearer token and the zone tag", async () => {
    const fetchImpl = respondWith(readFixture("cloudflare-analytics.json"));
    await fetchCloudflareDaily({ ...options, fetchImpl });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
    expect(JSON.parse(init.body as string).variables.zoneTag).toBe("zone-abc");
  });

  it("throws on a GraphQL error rather than returning an empty series", async () => {
    const payload = { data: null, errors: [{ message: "zone not found" }] };
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith(payload) })
    ).rejects.toThrow(/zone not found/);
  });

  it("throws on a non-200 response", async () => {
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith({}, 503) })
    ).rejects.toThrow(/503/);
  });

  it("throws when the zone is missing from the payload, instead of reporting zero", async () => {
    await expect(
      fetchCloudflareDaily({ ...options, fetchImpl: respondWith({ data: { viewer: { zones: [] } } }) })
    ).rejects.toThrow(/no zone/i);
  });
});

describe("app endpoint poller", () => {
  const options = { statsUrl: "https://quirky.gg/_marketing/stats", token: "app-token", since: "2026-08-30" };

  it("maps metrics onto app-owned metrics only", async () => {
    const { points } = await fetchAppEndpointDaily({
      ...options,
      fetchImpl: respondWith(readFixture("marketing-stats.json"))
    });

    expect(points).toContainEqual({ date: "2026-08-31", metric: "signups", value: 12, source: "app_endpoint" });
    expect(points).toContainEqual({ date: "2026-08-31", metric: "plays", value: 340, source: "app_endpoint" });
    expect(points.every((p) => p.source === "app_endpoint")).toBe(true);
  });

  it("flattens by_attribution into rows keyed by short-link code", async () => {
    const { byAttribution } = await fetchAppEndpointDaily({
      ...options,
      fetchImpl: respondWith(readFixture("marketing-stats.json"))
    });

    expect(byAttribution).toContainEqual({ date: "2026-08-31", code: "mkt_a1b2c3", metric: "signups", value: 3 });
    expect(byAttribution).toContainEqual({ date: "2026-08-31", code: "mkt_d4e5f6", metric: "signups", value: 1 });
    expect(byAttribution).toContainEqual({ date: "2026-08-30", code: "mkt_a1b2c3", metric: "signups", value: 2 });
  });

  it("sends the bearer token and the since parameter", async () => {
    const fetchImpl = respondWith(readFixture("marketing-stats.json"));
    await fetchAppEndpointDaily({ ...options, fetchImpl });

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://quirky.gg/_marketing/stats?since=2026-08-30");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer app-token");
  });

  it("drops a metric the app tier does not own, and keeps the rest", async () => {
    const payload = {
      product: "quirky",
      days: [{ date: "2026-08-31", metrics: { plays: 5, pageviews: 999 }, by_attribution: {} }]
    };
    const { points } = await fetchAppEndpointDaily({ ...options, fetchImpl: respondWith(payload) });

    expect(points.map((p) => p.metric)).toEqual(["plays"]);
  });

  it("throws on a non-200 response", async () => {
    await expect(
      fetchAppEndpointDaily({ ...options, fetchImpl: respondWith({}, 401) })
    ).rejects.toThrow(/401/);
  });

  it("throws when days is missing, instead of reporting an empty day", async () => {
    await expect(
      fetchAppEndpointDaily({ ...options, fetchImpl: respondWith({ product: "quirky" }) })
    ).rejects.toThrow(/days/);
  });

  it("skips a non-numeric metric value rather than writing NaN", async () => {
    const payload = {
      product: "quirky",
      days: [{ date: "2026-08-31", metrics: { plays: "many", signups: 3 }, by_attribution: {} }]
    };
    const { points } = await fetchAppEndpointDaily({ ...options, fetchImpl: respondWith(payload) });
    expect(points).toEqual([{ date: "2026-08-31", metric: "signups", value: 3, source: "app_endpoint" }]);
  });
});
```

- [ ] **Step 4: Run to verify they fail**

```bash
npx vitest run tests/traffic-pollers.test.ts
```

Expected: FAIL — cannot resolve the two new modules.

- [ ] **Step 5: Implement the Cloudflare client**

Create `worker/traffic/cloudflare.ts`:

```ts
import { CLOUDFLARE_METRICS } from "./metrics.js";
import type { DailyPoint } from "./repository.js";

export type FetchLike = typeof fetch;

const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";

const QUERY = `query($zoneTag:String!,$since:Date!,$until:Date!){
  viewer{
    zones(filter:{zoneTag:$zoneTag}){
      httpRequests1dGroups(limit:60,filter:{date_geq:$since,date_leq:$until}){
        dimensions{date}
        sum{pageViews requests}
        uniq{uniques}
      }
    }
  }
}`;

interface ZoneGroup {
  dimensions?: { date?: string };
  sum?: { pageViews?: number; requests?: number };
  uniq?: { uniques?: number };
}

export async function fetchCloudflareDaily(options: {
  zoneTag: string;
  apiToken: string;
  since: string;
  until: string;
  fetchImpl?: FetchLike;
}): Promise<DailyPoint[]> {
  const doFetch = options.fetchImpl ?? fetch;

  const response = await doFetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { zoneTag: options.zoneTag, since: options.since, until: options.until }
    })
  });

  if (!response.ok) {
    throw new Error(`Cloudflare Analytics returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    data?: { viewer?: { zones?: Array<{ httpRequests1dGroups?: ZoneGroup[] }> } };
    errors?: Array<{ message?: string }> | null;
  };

  // A GraphQL error arrives with HTTP 200. Throwing here is what stops a bad
  // token from being recorded as a day of zero traffic.
  if (payload.errors && payload.errors.length > 0) {
    throw new Error(`Cloudflare Analytics error: ${payload.errors.map((e) => e.message).join("; ")}`);
  }

  const zone = payload.data?.viewer?.zones?.[0];
  if (!zone) {
    throw new Error(`Cloudflare Analytics returned no zone for zoneTag ${options.zoneTag}`);
  }

  const points: DailyPoint[] = [];
  for (const group of zone.httpRequests1dGroups ?? []) {
    const date = group.dimensions?.date;
    if (!date) continue;

    const values: Record<(typeof CLOUDFLARE_METRICS)[number], number | undefined> = {
      pageviews: group.sum?.pageViews,
      unique_visitors: group.uniq?.uniques,
      requests: group.sum?.requests
    };

    for (const metric of CLOUDFLARE_METRICS) {
      const value = values[metric];
      if (typeof value === "number" && Number.isFinite(value)) {
        points.push({ date, metric, value, source: "cloudflare_zone" });
      }
    }
  }

  return points;
}
```

- [ ] **Step 6: Implement the app-endpoint client**

Create `worker/traffic/app-endpoint.ts`:

```ts
import { APP_METRICS } from "./metrics.js";
import type { DailyPoint } from "./repository.js";
import type { FetchLike } from "./cloudflare.js";

export interface AttributionRow {
  date: string;
  code: string;
  metric: string;
  value: number;
}

interface StatsDay {
  date?: string;
  metrics?: Record<string, unknown>;
  by_attribution?: Record<string, Record<string, unknown>>;
}

const APP_METRIC_SET = new Set<string>(APP_METRICS);

export async function fetchAppEndpointDaily(options: {
  statsUrl: string;
  token: string;
  since: string;
  fetchImpl?: FetchLike;
}): Promise<{ points: DailyPoint[]; byAttribution: AttributionRow[] }> {
  const doFetch = options.fetchImpl ?? fetch;
  const url = `${options.statsUrl}?since=${encodeURIComponent(options.since)}`;

  const response = await doFetch(url, {
    headers: { Authorization: `Bearer ${options.token}` }
  });

  if (!response.ok) {
    throw new Error(`${options.statsUrl} returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { product?: string; days?: StatsDay[] };
  if (!Array.isArray(payload.days)) {
    throw new Error(`${options.statsUrl} returned no "days" array`);
  }

  const points: DailyPoint[] = [];
  const byAttribution: AttributionRow[] = [];

  for (const day of payload.days) {
    const date = day.date;
    if (!date) continue;

    for (const [metric, raw] of Object.entries(day.metrics ?? {})) {
      // An app that reports a Cloudflare-owned metric is dropped here rather
      // than rejected at the repository, so one bad key does not fail the poll.
      if (!APP_METRIC_SET.has(metric)) continue;
      if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
      points.push({ date, metric, value: raw, source: "app_endpoint" });
    }

    for (const [code, metrics] of Object.entries(day.by_attribution ?? {})) {
      for (const [metric, raw] of Object.entries(metrics ?? {})) {
        if (!APP_METRIC_SET.has(metric)) continue;
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        byAttribution.push({ date, code, metric, value: raw });
      }
    }
  }

  return { points, byAttribution };
}
```

- [ ] **Step 7: Run the tests to verify they pass**

```bash
npx vitest run tests/traffic-pollers.test.ts && npm run worker:check
```

Expected: 12 passed, no type errors.

- [ ] **Step 8: Commit**

```bash
git add worker/traffic/cloudflare.ts worker/traffic/app-endpoint.ts \
        tests/traffic-pollers.test.ts tests/helpers/fixtures
git commit -m "$(cat <<'MSG'
feat: add the Cloudflare and app-endpoint traffic clients

Both throw on failure rather than returning an empty series, so a bad token
can never be recorded as a day of zero traffic. Contract tests run against
recorded fixtures, so an upstream shape change fails a test.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 7: Poll orchestration, wired into the existing cron

Spec §6 polling rules: poll hourly, always re-fetch today and yesterday and upsert, never render a failure as zero, and never let one source block another.

**Files:**
- Create: `worker/traffic/poll.ts`
- Modify: `worker/types.ts` (add `CF_API_TOKEN`, `CF_ACCOUNT_ID`), `worker/app.ts` (`scheduled()`)
- Test: `tests/traffic-poll.test.ts`

**Interfaces:**
- Consumes: `TrafficRepository`, `fetchCloudflareDaily`, `fetchAppEndpointDaily`, `Env`.
- Produces:
  - `interface PollSummary { polled: number; succeeded: number; failed: number; pointsWritten: number }`
  - `pollAllTrafficSources(deps: PollDeps): Promise<PollSummary>`
  - `interface PollDeps { repo: TrafficRepository; env: Env; now?: Date; fetchImpl?: FetchLike }`
  - `shouldPollNow(lastPolledAt: string | null, now: Date): boolean`

- [ ] **Step 1: Write the failing test**

Create `tests/traffic-poll.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrafficRepository } from "../worker/traffic/repository.js";
import { pollAllTrafficSources, shouldPollNow } from "../worker/traffic/poll.js";
import type { Env } from "../worker/types.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./migrations.test.js";

let db: TestD1;
let repo: TrafficRepository;

const env = { CF_API_TOKEN: "cf-token", QUIRKY_STATS_TOKEN: "app-token" } as unknown as Env;
const NOW = new Date("2026-08-31T10:00:00.000Z");

function addSource(id: string, kind: string, config: string) {
  db.exec(`INSERT INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
           VALUES ('${id}','prod_quirky','${kind}','${id}','${config}',1,'t','t')`);
}

const cfPayload = {
  data: { viewer: { zones: [{ httpRequests1dGroups: [
    { dimensions: { date: "2026-08-31" }, sum: { pageViews: 508, requests: 1902 }, uniq: { uniques: 291 } }
  ] }] } }
};
const appPayload = {
  product: "quirky",
  days: [{ date: "2026-08-31", metrics: { plays: 340, signups: 12 }, by_attribution: {} }]
};

beforeEach(() => {
  db = createTestD1();
  applyAllMigrations(db);
  repo = new TrafficRepository(db);
});

describe("shouldPollNow", () => {
  it("polls a source that has never been polled", () => {
    expect(shouldPollNow(null, NOW)).toBe(true);
  });
  it("polls a source last polled over an hour ago", () => {
    expect(shouldPollNow("2026-08-31T08:30:00.000Z", NOW)).toBe(true);
  });
  it("skips a source polled within the hour", () => {
    expect(shouldPollNow("2026-08-31T09:30:00.000Z", NOW)).toBe(false);
  });
});

describe("pollAllTrafficSources", () => {
  it("writes points from both tiers and reports success", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}');

    const fetchImpl = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.includes("cloudflare") ? cfPayload : appPayload), { status: 200 })
    ) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary).toEqual({ polled: 2, succeeded: 2, failed: 0, pointsWritten: 5 });
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual([
      "pageviews", "plays", "requests", "signups", "unique_visitors"
    ]);
  });

  it("re-fetches today and yesterday, so late data corrects itself", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(cfPayload), { status: 200 })) as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    const body = JSON.parse((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.variables.since).toBe("2026-08-30");
    expect(body.variables.until).toBe("2026-08-31");
  });

  it("keeps polling the remaining sources after one fails", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}');

    const fetchImpl = vi.fn(async (url: string) =>
      url.includes("cloudflare")
        ? new Response("boom", { status: 503 })
        : new Response(JSON.stringify(appPayload), { status: 200 })
    ) as unknown as typeof fetch;

    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(1);
    const rows = await repo.listDaily("prod_quirky", "2026-08-01");
    expect(rows.map((r) => r.metric).sort()).toEqual(["plays", "signups"]);
  });

  it("records the error on the failing source and writes no zero rows for it", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 503 })) as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    const source = (await repo.listActiveSources()).find((s) => s.id === "src_cf");
    expect(source?.lastError).toMatch(/503/);
    expect(await repo.listDaily("prod_quirky", "2026-08-01")).toEqual([]);
  });

  it("skips a source that was polled within the hour", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    await repo.recordSourceSuccess("src_cf", "2026-08-31T09:30:00.000Z");

    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const summary = await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect(summary.polled).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails a Cloudflare source with a clear error when the API token is unset", async () => {
    addSource("src_cf", "cloudflare_zone", '{"zoneTag":"zone-abc"}');
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env: {} as Env, now: NOW, fetchImpl });

    const source = (await repo.listActiveSources())[0];
    expect(source.lastError).toMatch(/CF_API_TOKEN/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails an app source with a clear error when its token variable is unset", async () => {
    addSource("src_app", "app_endpoint", '{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"MISSING_VAR"}');
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    await pollAllTrafficSources({ repo, env, now: NOW, fetchImpl });

    expect((await repo.listActiveSources())[0].lastError).toMatch(/MISSING_VAR/);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
npx vitest run tests/traffic-poll.test.ts
```

Expected: FAIL — cannot resolve `../worker/traffic/poll.js`.

- [ ] **Step 3: Add the two new env vars**

Edit `worker/types.ts`. Inside `interface Env`, after `STATS_KEY?: string;` add:

```ts
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  // Per-source app tokens are looked up by name from traffic_sources.config_json
  // ("tokenVar"), so adding an app does not require editing this interface.
  [secret: string]: unknown;
```

Note: the index signature is what lets `tokenVar` resolve a secret by name. It is added deliberately and is the only loose typing in the module.

- [ ] **Step 4: Implement the orchestrator**

Create `worker/traffic/poll.ts`:

```ts
import type { Env } from "../types.js";
import { fetchAppEndpointDaily } from "./app-endpoint.js";
import { fetchCloudflareDaily, type FetchLike } from "./cloudflare.js";
import type { DailyPoint, TrafficRepository, TrafficSource } from "./repository.js";

const HOUR_MS = 60 * 60 * 1000;

export interface PollSummary {
  polled: number;
  succeeded: number;
  failed: number;
  pointsWritten: number;
}

export interface PollDeps {
  repo: TrafficRepository;
  env: Env;
  now?: Date;
  fetchImpl?: FetchLike;
}

export function shouldPollNow(lastPolledAt: string | null, now: Date): boolean {
  if (!lastPolledAt) return true;
  return now.getTime() - Date.parse(lastPolledAt) >= HOUR_MS;
}

function isoDate(date: Date, dayOffset = 0): string {
  return new Date(date.getTime() + dayOffset * 86400000).toISOString().slice(0, 10);
}

async function fetchForSource(
  source: TrafficSource,
  deps: Required<Pick<PollDeps, "env">> & { now: Date; fetchImpl?: FetchLike }
): Promise<DailyPoint[]> {
  // Always re-fetch today and yesterday. Late data then corrects itself, and a
  // missed run heals on the next one.
  const until = isoDate(deps.now);
  const since = isoDate(deps.now, -1);

  if (source.kind === "cloudflare_zone") {
    const apiToken = deps.env.CF_API_TOKEN;
    if (!apiToken) throw new Error("CF_API_TOKEN is not set on the Worker");
    const zoneTag = source.config.zoneTag;
    if (!zoneTag) throw new Error(`Source ${source.id} has no zoneTag in config_json`);
    return fetchCloudflareDaily({ zoneTag, apiToken, since, until, fetchImpl: deps.fetchImpl });
  }

  const statsUrl = source.config.statsUrl;
  if (!statsUrl) throw new Error(`Source ${source.id} has no statsUrl in config_json`);
  const tokenVar = source.config.tokenVar ?? "";
  const token = typeof deps.env[tokenVar] === "string" ? (deps.env[tokenVar] as string) : "";
  if (!token) throw new Error(`Secret ${tokenVar || "(unnamed)"} is not set on the Worker`);

  const { points } = await fetchAppEndpointDaily({ statsUrl, token, since, fetchImpl: deps.fetchImpl });
  return points;
}

export async function pollAllTrafficSources(deps: PollDeps): Promise<PollSummary> {
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();
  const summary: PollSummary = { polled: 0, succeeded: 0, failed: 0, pointsWritten: 0 };

  for (const source of await deps.repo.listActiveSources()) {
    if (!shouldPollNow(source.lastPolledAt, now)) continue;
    summary.polled += 1;

    // Each source is isolated. One failure must not stop the others, and must
    // never write a zero row, because a zero is indistinguishable from a dead day.
    try {
      const points = await fetchForSource(source, { env: deps.env, now, fetchImpl: deps.fetchImpl });
      summary.pointsWritten += await deps.repo.upsertDaily(source.productId, points);
      await deps.repo.recordSourceSuccess(source.id, nowIso);
      summary.succeeded += 1;
    } catch (error) {
      await deps.repo.recordSourceFailure(source.id, nowIso, String((error as Error)?.message ?? error));
      summary.failed += 1;
    }
  }

  return summary;
}
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
npx vitest run tests/traffic-poll.test.ts && npm run worker:check
```

Expected: 10 passed, no type errors.

- [ ] **Step 6: Wire into the existing cron**

The cron already runs every minute. `shouldPollNow` provides the hourly gate, so no cron change is needed — and changing `triggers.crons` would alter publish timing.

Edit `worker/app.ts`. Add the import near the other worker imports:

```ts
import { TrafficRepository } from "./traffic/repository.js";
import { pollAllTrafficSources } from "./traffic/poll.js";
```

Replace the body of `scheduled()` (currently at `worker/app.ts:229`) with:

```ts
  async scheduled(nowIso: string): Promise<void> {
    await this.maintainThreadsToken();
    await this.enqueueDueSchedules(nowIso);
    await this.checkGeoSignals();
    // Traffic polling is last and self-isolating. A poller fault must never
    // delay or skip the publish path above it.
    try {
      await pollAllTrafficSources({ repo: new TrafficRepository(this.env.DB), env: this.env });
    } catch (error) {
      console.error("traffic poll failed", error);
    }
  }
```

- [ ] **Step 7: Verify the whole suite and the Worker boot**

```bash
npm test && npm run worker:check
npx wrangler dev --local --port 8788 &
sleep 6 && curl -s localhost:8788/healthz && kill %1
```

Expected: all tests pass, `{"ok":true,...}`.

- [ ] **Step 8: Set the Cloudflare token secret and register the first two sources**

```bash
npx wrangler secret put CF_API_TOKEN
npx wrangler secret put QUIRKY_STATS_TOKEN
```

Then register the sources. Replace `YOUR_ZONE_TAG` with the real tag for `quirky.gg`:

```bash
npx wrangler d1 execute threads-autoposter --remote --command "$(cat <<'SQL'
INSERT OR IGNORE INTO traffic_sources (id, product_id, kind, label, config_json, is_active, created_at, updated_at)
VALUES
 ('src_quirky_zone','prod_quirky','cloudflare_zone','quirky.gg zone','{"zoneTag":"YOUR_ZONE_TAG"}',1,'2026-09-01T00:00:00.000Z','2026-09-01T00:00:00.000Z'),
 ('src_quirky_app','prod_quirky','app_endpoint','quirky.gg /_marketing/stats','{"statsUrl":"https://quirky.gg/_marketing/stats","tokenVar":"QUIRKY_STATS_TOKEN"}',0,'2026-09-01T00:00:00.000Z','2026-09-01T00:00:00.000Z');
SQL
)"
```

The app-endpoint source is inserted with `is_active = 0` on purpose: `quirky.gg` does not implement `/_marketing/stats` yet. Activate it once that handler exists. Until then the Cloudflare tier works alone, which is exactly the isolation the design requires.

- [ ] **Step 9: Commit**

```bash
git add worker/traffic/poll.ts worker/types.ts worker/app.ts tests/traffic-poll.test.ts
git commit -m "$(cat <<'MSG'
feat: poll both traffic tiers from the existing cron

The one-minute cron is unchanged; shouldPollNow provides the hourly gate.
Every source is isolated, and a failure records last_error rather than
writing a zero row.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 8: Tagged short links

Spec §8: clicks are the universal signal, and the only one available for Hacker News and Xiaohongshu.

**Files:**
- Create: `migrations/0005_links.sql`, `worker/links.ts`
- Modify: `worker/app.ts` (redirect route), `tests/migrations.test.ts`
- Test: `tests/links.test.ts`

**Interfaces:**
- Consumes: `D1Database`, `TrafficRepository`.
- Produces:
  - `generateShortCode(random?: () => number): string` — returns `mkt_` plus six lowercase base-36 characters
  - `interface Link { id: string; code: string; productId: string; contentRef: string; destinationUrl: string; utmSource: string; utmMedium: string; utmCampaign: string; utmContent: string; createdAt: string }`
  - `class LinkRepository { constructor(db: D1Database); createLink(input): Promise<Link>; getByCode(code): Promise<Link | null>; listLinks(): Promise<Array<Link & { clicks: number }>>; recordClick(linkId, at, referrer, country): Promise<void>; clicksByCode(sinceDate): Promise<Record<string, number>> }`
  - `buildDestination(link: Link): string` — appends the UTM parameters, with `utm_content` defaulting to the short code

The spec's illustrative example is `mkt_a1b2`. Six characters are used instead of four: 36^6 keeps collisions negligible at any realistic volume, and the `mkt_` shape the attribution contract depends on is unchanged.

- [ ] **Step 1: Write the failing migration test**

Append to `tests/migrations.test.ts`, inside the existing `describe` block:

```ts
  it("creates the link tables and enforces a unique code", async () => {
    const db = createTestD1();
    applyAllMigrations(db);

    const insert = "INSERT INTO links (id, code, product_id, destination_url, created_at) VALUES (?, ?, ?, ?, ?)";
    await db.prepare(insert).bind("l1", "mkt_aaa111", "prod_quirky", "https://quirky.gg", "t").run();

    await expect(
      db.prepare(insert).bind("l2", "mkt_aaa111", "prod_quirky", "https://quirky.gg", "t").run()
    ).rejects.toThrow();
  });
```

- [ ] **Step 2: Write the failing links test**

Create `tests/links.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { LinkRepository, buildDestination, generateShortCode } from "../worker/links.js";
import { createTestD1, type TestD1 } from "./helpers/d1.js";
import { applyAllMigrations } from "./migrations.test.js";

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
});
```

- [ ] **Step 3: Run both to verify they fail**

```bash
npx vitest run tests/links.test.ts tests/migrations.test.ts
```

Expected: FAIL — `no such table: links`, and cannot resolve `../worker/links.js`.

- [ ] **Step 4: Write the migration**

Create `migrations/0005_links.sql`:

```sql
-- Phase 1: tagged short links and their clicks.
-- Clicks are the universal measurement signal, and the only one available for
-- Hacker News and Xiaohongshu.
-- Apply: npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0005_links.sql)"

CREATE TABLE IF NOT EXISTS links (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  product_id      TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  content_ref     TEXT NOT NULL DEFAULT '',
  destination_url TEXT NOT NULL,
  utm_source      TEXT NOT NULL DEFAULT '',
  utm_medium      TEXT NOT NULL DEFAULT '',
  utm_campaign    TEXT NOT NULL DEFAULT '',
  utm_content     TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS link_clicks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id    TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  clicked_at TEXT NOT NULL,
  referrer   TEXT NOT NULL DEFAULT '',
  country    TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_link_clicks_link ON link_clicks(link_id, clicked_at DESC);
```

- [ ] **Step 5: Implement the links module**

Create `worker/links.ts`:

```ts
import type { D1Database } from "./types.js";

export interface Link {
  id: string;
  code: string;
  productId: string;
  contentRef: string;
  destinationUrl: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  createdAt: string;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

// The spec's illustrative code is mkt_a1b2. Six characters are used here so
// collisions stay negligible; the mkt_ shape the attribution contract keys on
// is unchanged.
export function generateShortCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += ALPHABET[Math.floor(random() * ALPHABET.length) % ALPHABET.length];
  }
  return `mkt_${code}`;
}

export function buildDestination(link: Link): string {
  const url = new URL(link.destinationUrl);
  const params: Array<[string, string]> = [
    ["utm_source", link.utmSource],
    ["utm_medium", link.utmMedium],
    ["utm_campaign", link.utmCampaign],
    // Defaulting utm_content to the short code is what makes by_attribution
    // in the /_marketing/stats contract resolvable back to a link.
    ["utm_content", link.utmContent || link.code]
  ];

  for (const [key, value] of params) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function mapLink(row: Record<string, unknown>): Link {
  return {
    id: String(row.id),
    code: String(row.code),
    productId: String(row.product_id),
    contentRef: String(row.content_ref ?? ""),
    destinationUrl: String(row.destination_url),
    utmSource: String(row.utm_source ?? ""),
    utmMedium: String(row.utm_medium ?? ""),
    utmCampaign: String(row.utm_campaign ?? ""),
    utmContent: String(row.utm_content ?? ""),
    createdAt: String(row.created_at)
  };
}

export class LinkRepository {
  constructor(private readonly db: D1Database) {}

  async createLink(input: {
    productId: string;
    destinationUrl: string;
    contentRef?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
  }): Promise<Link> {
    const link: Link = {
      id: crypto.randomUUID(),
      code: generateShortCode(),
      productId: input.productId,
      contentRef: input.contentRef ?? "",
      destinationUrl: input.destinationUrl,
      utmSource: input.utmSource ?? "",
      utmMedium: input.utmMedium ?? "",
      utmCampaign: input.utmCampaign ?? "",
      utmContent: input.utmContent ?? "",
      createdAt: new Date().toISOString()
    };

    await this.db
      .prepare(
        `INSERT INTO links (id, code, product_id, content_ref, destination_url, utm_source, utm_medium, utm_campaign, utm_content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        link.id, link.code, link.productId, link.contentRef, link.destinationUrl,
        link.utmSource, link.utmMedium, link.utmCampaign, link.utmContent, link.createdAt
      )
      .run();

    return link;
  }

  async getByCode(code: string): Promise<Link | null> {
    const row = await this.db.prepare("SELECT * FROM links WHERE code = ?").bind(code).first();
    return row ? mapLink(row) : null;
  }

  async listLinks(): Promise<Array<Link & { clicks: number }>> {
    const rows = await this.db
      .prepare(
        `SELECT l.*, COUNT(c.id) AS clicks
         FROM links l LEFT JOIN link_clicks c ON c.link_id = l.id
         GROUP BY l.id ORDER BY l.created_at DESC`
      )
      .all();
    return rows.results.map((row) => ({ ...mapLink(row), clicks: Number(row.clicks ?? 0) }));
  }

  async recordClick(linkId: string, at: string, referrer: string, country: string): Promise<void> {
    await this.db
      .prepare("INSERT INTO link_clicks (link_id, clicked_at, referrer, country) VALUES (?, ?, ?, ?)")
      .bind(linkId, at, referrer.slice(0, 500), country.slice(0, 8))
      .run();
  }

  // The attribution join: short code to click count. by_attribution from the
  // app endpoint keys on the same code, which closes the chain from post to signup.
  async clicksByCode(sinceDate: string): Promise<Record<string, number>> {
    const rows = await this.db
      .prepare(
        `SELECT l.code AS code, COUNT(c.id) AS clicks
         FROM links l JOIN link_clicks c ON c.link_id = l.id
         WHERE c.clicked_at >= ? GROUP BY l.code`
      )
      .bind(sinceDate)
      .all();

    return Object.fromEntries(rows.results.map((row) => [String(row.code), Number(row.clicks)]));
  }
}
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
npx vitest run tests/links.test.ts tests/migrations.test.ts && npm run worker:check
```

Expected: all pass.

- [ ] **Step 7: Add the redirect route**

Edit `worker/app.ts`. Add the import:

```ts
import { LinkRepository, buildDestination } from "./links.js";
```

Insert this block immediately after the `/healthz` line (currently `worker/app.ts:243`), before `/api/schedule-feed`:

```ts
    // Short-link redirect. Placed before every authenticated route because it is
    // public by design: the code is the only credential a reader ever has.
    const shortCode = path.match(/^\/r\/(mkt_[a-z0-9]+)$/);
    if (request.method === "GET" && shortCode) {
      const linkRepo = new LinkRepository(this.env.DB);
      const link = await linkRepo.getByCode(shortCode[1]);
      if (!link) return new Response("Unknown link", { status: 404 });

      // Recording must never delay or break the redirect. A lost click is a
      // smaller failure than a dead link in a live post.
      try {
        await linkRepo.recordClick(
          link.id,
          new Date().toISOString(),
          request.headers.get("referer") ?? "",
          request.headers.get("cf-ipcountry") ?? ""
        );
      } catch (error) {
        console.error("click record failed", error);
      }

      return Response.redirect(buildDestination(link), 302);
    }
```

- [ ] **Step 8: Verify the redirect end to end**

```bash
npx wrangler d1 execute threads-autoposter --local --command "$(cat migrations/0004_products_and_traffic.sql)"
npx wrangler d1 execute threads-autoposter --local --command "$(cat migrations/0005_links.sql)"
npx wrangler d1 execute threads-autoposter --local --command "INSERT INTO links (id, code, product_id, destination_url, utm_source, utm_medium, created_at) VALUES ('l1','mkt_test01','prod_quirky','https://quirky.gg/apps/cosmic','threads','social','2026-09-01')"
npx wrangler dev --local --port 8788 &
sleep 6
curl -s -o /dev/null -D - localhost:8788/r/mkt_test01 | grep -i "^location\|^HTTP"
curl -s -o /dev/null -w "%{http_code}\n" localhost:8788/r/mkt_nope99
kill %1
```

Expected: `HTTP/1.1 302`, a `location` header containing `utm_content=mkt_test01`, and `404` for the unknown code.

- [ ] **Step 9: Apply 0005 to the live D1 and commit**

```bash
npx wrangler d1 execute threads-autoposter --remote --command "$(cat migrations/0005_links.sql)"

git add migrations/0005_links.sql worker/links.ts worker/app.ts tests/links.test.ts tests/migrations.test.ts
git commit -m "$(cat <<'MSG'
feat: add tagged short links and the redirect

utm_content defaults to the short code, which is what makes by_attribution
from the app-endpoint contract resolvable back to a link. Click recording is
wrapped so a database fault never turns a live post's link into a dead one.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 9: Rename the shell to Flywheel and make the overview honest

The current UI describes an app that no longer exists. `DEFAULT_APP_NAME` is `"Threads Autoposter"`, the hero says "Gemini edition • Threads-first scheduling" and "before wiring live credentials", and the nav has no route to any traffic data. Credentials are wired and the campaign is live.

Design brief from the operator: **functional, not fancy.** Reuse the existing CSS tokens and `.card` / `.grid` / `.pill` classes. Add no dependency and no chart library.

**Files:**
- Modify: `src/views/render.ts`, `src/public/styles/app.css`, `wrangler.jsonc`
- Test: `tests/views.test.ts` (create)

**Interfaces:**
- Consumes: nothing new.
- Produces: `export function escapeHtml(input: string): string` — `src/views/traffic.ts` in Task 10 imports it. `renderDashboardPage` gains a required `traffic: TrafficSummary` field, where `interface TrafficSummary { products: number; pageviews7d: number | null; clicks7d: number; stalestSourceHours: number | null; failingSources: number }`.

`pageviews7d` is `number | null`. Null means no data, and the page must say "no data", never "0".

- [ ] **Step 1: Write the failing test**

Create `tests/views.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { renderDashboardPage, renderPage } from "../src/views/render.js";

const emptyDashboard = {
  drafts: [],
  schedules: [],
  jobs: [],
  dryRunMode: true,
  isConnected: false,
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
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run tests/views.test.ts
```

Expected: FAIL — the shell still says Threads Autoposter.

- [ ] **Step 3: Rewrite the shell**

Edit `src/views/render.ts`.

Change line 5:

```ts
const DEFAULT_APP_NAME = "Flywheel";
```

Export `escapeHtml` — change `function escapeHtml(` to `export function escapeHtml(`.

Replace the `nav()` item list:

```ts
  const items = [
    ["/", "Overview"],
    ["/traffic", "Traffic"],
    ["/products", "Products"],
    ["/links", "Links"],
    ["/drafts", "Drafts"],
    ["/schedules", "Schedules"],
    ["/history", "History"],
    ["/settings", "Settings"]
  ];
```

Replace the `<section class="hero">` block inside `renderPage` with:

```html
          <section class="hero">
            <h1>${escapeHtml(appName)}</h1>
            <p>Watch traffic across the app portfolio, prepare promotion, and measure what worked.</p>
          </section>
```

The stale `<p class="pill warn">` line is deleted outright.

- [ ] **Step 4: Add the traffic tiles to the overview**

In `src/views/render.ts`, add above `renderDashboardPage`:

```ts
export interface TrafficSummary {
  products: number;
  pageviews7d: number | null;
  clicks7d: number;
  stalestSourceHours: number | null;
  failingSources: number;
}

// A null total means no data was collected, which is not the same as zero
// traffic. Rendering it as 0 would make a broken poller look like a dead week.
function statValue(value: number | null): string {
  return value === null ? "No data" : value.toLocaleString("en-US");
}
```

Add `traffic: TrafficSummary;` to the `renderDashboardPage` input type, and replace the first `<section class="grid three">` with:

```ts
      <section class="grid three">
        <article class="card">
          <h2>Pageviews, 7 days</h2>
          <p class="stat">${statValue(input.traffic.pageviews7d)}</p>
          <p class="muted">Across ${input.traffic.products} product${input.traffic.products === 1 ? "" : "s"}. <a href="/traffic">See the breakdown</a>.</p>
        </article>
        <article class="card">
          <h2>Link clicks, 7 days</h2>
          <p class="stat">${input.traffic.clicks7d.toLocaleString("en-US")}</p>
          <p class="muted">${input.traffic.stalestSourceHours === null ? "No source has reported yet." : `Freshest data is ${input.traffic.stalestSourceHours}h old.`}</p>
        </article>
        <article class="card">
          <h2>Publish mode</h2>
          <p class="stat">${input.dryRunMode ? "Dry run" : "Live"}</p>
          <p class="muted">${input.isConnected ? "Threads account connected." : "Threads account not connected yet."}</p>
          ${input.traffic.failingSources > 0
            ? `<p class="pill error">${input.traffic.failingSources} source${input.traffic.failingSources === 1 ? "" : "s"} failing</p>`
            : ""}
        </article>
      </section>
      <section class="grid three" style="margin-top: 18px;">
        <article class="card"><h2>Drafts</h2><p class="stat">${input.drafts.length}</p><p class="muted">Saved ideas and ready-to-post copy.</p></article>
        <article class="card"><h2>Active schedules</h2><p class="stat">${input.schedules.filter((schedule) => schedule.isActive).length}</p><p class="muted">Recurring jobs waiting for the worker.</p></article>
        <article class="card"><h2>Recent jobs</h2><p class="stat">${input.jobs.length}</p><p class="muted"><a href="/history">Open the history</a>.</p></article>
      </section>
```

- [ ] **Step 5: Update the Worker's dashboard route to supply the summary**

In `worker/app.ts`, replace the `GET /` handler with:

```ts
    if (request.method === "GET" && path === "/") {
      const traffic = new TrafficRepository(this.env.DB);
      const linkRepo = new LinkRepository(this.env.DB);
      const since = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);

      const products = await traffic.listProducts();
      const sources = await traffic.listActiveSources();

      let pageviews7d: number | null = null;
      for (const product of products) {
        for (const point of await traffic.listDaily(product.id, since)) {
          if (point.metric === "pageviews") pageviews7d = (pageviews7d ?? 0) + point.value;
        }
      }

      const clicks = await linkRepo.clicksByCode(since);
      const freshest = sources
        .map((source) => (source.lastPolledAt ? Date.now() - Date.parse(source.lastPolledAt) : null))
        .filter((ms): ms is number => ms !== null)
        .sort((a, b) => a - b)[0];

      return html(renderDashboardPage({
        appName,
        drafts: await drafts.listDrafts(),
        schedules: await schedules.listSchedules(),
        jobs: await jobs.listRecentJobs(6),
        dryRunMode: (await settings.getSettings()).dryRunMode,
        isConnected: Boolean((await settings.getThreadsConnection())?.accessToken),
        traffic: {
          products: products.length,
          pageviews7d,
          clicks7d: Object.values(clicks).reduce((sum, n) => sum + n, 0),
          stalestSourceHours: freshest === undefined ? null : Math.floor(freshest / 3600000),
          failingSources: sources.filter((source) => source.lastError).length
        }
      }));
    }
```

- [ ] **Step 6: Update the cosmetic APP_NAME var**

In `wrangler.jsonc`, change only this line inside `vars`:

```json
    "APP_NAME": "Flywheel",
```

**Do not touch** the top-level `"name"`, `d1_databases[0].database_name`, or either queue name. See Global Constraints.

- [ ] **Step 7: Add the three CSS rules Task 10 needs**

Append to `src/public/styles/app.css`. No token is changed.

```css
.pill.gap {
  background: rgba(108, 97, 86, 0.16);
  color: var(--muted);
}

.sparkline {
  display: block;
  width: 100%;
  height: 56px;
  overflow: visible;
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.95rem;
}

.table th,
.table td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
}

.table th {
  color: var(--muted);
  font-weight: 600;
}

.table td.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
```

- [ ] **Step 8: Run the tests and the type check**

```bash
npx vitest run tests/views.test.ts && npm run worker:check && npm test
```

Expected: 9 view tests pass, no type errors, whole suite green.

- [ ] **Step 9: Commit**

```bash
git add src/views/render.ts src/public/styles/app.css wrangler.jsonc worker/app.ts tests/views.test.ts
git commit -m "$(cat <<'MSG'
feat: rename the shell to Flywheel and surface traffic on the overview

The hero described a pre-launch Threads-only tool. Nav now reaches traffic,
products, and links. A null pageview total renders as "No data", never 0.
The Worker name, D1 database_name, and queue names are unchanged on purpose.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 10: The traffic page

**Files:**
- Create: `src/views/traffic.ts`
- Modify: `worker/app.ts` (add `GET /traffic`), `worker/tsconfig.json` (include the new view)
- Test: `tests/views-traffic.test.ts`

**Interfaces:**
- Consumes: `escapeHtml`, `renderPage` from `src/views/render.ts`; `Product`, `TrafficSource` from `worker/traffic/repository.ts`.
- Produces:
  - `sparkline(points: Array<{ date: string; value: number | null }>): string` — inline SVG, gaps left unconnected
  - `renderTrafficPage(input: TrafficPageInput): string`
  - `interface ProductTraffic { product: Product; series: Record<string, Array<{ date: string; value: number | null }>>; sources: TrafficSource[] }`
  - `interface TrafficPageInput { products: ProductTraffic[]; days: number; appName?: string; flash?: string }`

- [ ] **Step 1: Write the failing test**

Create `tests/views-traffic.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { renderTrafficPage, sparkline } from "../src/views/traffic.js";
import type { Product, TrafficSource } from "../worker/traffic/repository.js";

const product: Product = {
  id: "prod_quirky", slug: "quirky", name: "Quirky", url: "https://quirky.gg",
  status: "active", positioning: "", icp: "", locales: "en,yue", assetPath: ""
};

const healthySource: TrafficSource = {
  id: "src_cf", productId: "prod_quirky", kind: "cloudflare_zone", label: "quirky.gg zone",
  config: {}, isActive: true, lastPolledAt: "2026-08-31T09:00:00.000Z", lastError: null
};

const failingSource: TrafficSource = { ...healthySource, id: "src_bad", lastError: "HTTP 503" };

const series = [
  { date: "2026-08-29", value: 100 },
  { date: "2026-08-30", value: null },
  { date: "2026-08-31", value: 300 }
];

describe("sparkline", () => {
  it("renders an SVG", () => {
    expect(sparkline(series)).toContain("<svg");
  });

  it("breaks the line at a gap instead of drawing through it", () => {
    const svg = sparkline(series);
    // Two single-point segments, not one polyline spanning the missing day.
    expect(svg.match(/<polyline/g) ?? []).toHaveLength(0);
    expect(svg).toContain("circle");
  });

  it("draws one connected polyline when there is no gap", () => {
    const svg = sparkline([
      { date: "2026-08-29", value: 100 },
      { date: "2026-08-30", value: 200 },
      { date: "2026-08-31", value: 300 }
    ]);
    expect(svg.match(/<polyline/g) ?? []).toHaveLength(1);
  });

  it("renders an empty-state SVG rather than throwing on no data", () => {
    const svg = sparkline([{ date: "2026-08-31", value: null }]);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("NaN");
  });

  it("does not divide by zero when every value is identical", () => {
    const svg = sparkline([
      { date: "2026-08-30", value: 50 },
      { date: "2026-08-31", value: 50 }
    ]);
    expect(svg).not.toContain("NaN");
  });
});

describe("renderTrafficPage", () => {
  const base = {
    days: 30,
    products: [{ product, series: { pageviews: series, plays: [] }, sources: [healthySource] }]
  };

  it("names each product and links to it", () => {
    const html = renderTrafficPage(base);
    expect(html).toContain("Quirky");
    expect(html).toContain("https://quirky.gg");
  });

  it("labels the metric and its owning tier", () => {
    const html = renderTrafficPage(base);
    expect(html).toContain("pageviews");
    expect(html).toMatch(/Cloudflare/i);
  });

  it("marks a gap in the series", () => {
    expect(renderTrafficPage(base)).toMatch(/1 day with no data|gap/i);
  });

  it("shows a failing source's error text instead of a zero chart", () => {
    const html = renderTrafficPage({
      ...base,
      products: [{ product, series: { pageviews: [] }, sources: [failingSource] }]
    });
    expect(html).toContain("HTTP 503");
  });

  it("tells the operator when no product has any source yet", () => {
    const html = renderTrafficPage({ days: 30, products: [{ product, series: {}, sources: [] }] });
    expect(html).toMatch(/no traffic source/i);
  });

  it("escapes a hostile product name", () => {
    const hostile = { ...product, name: '<img src=x onerror=alert(1)>' };
    const html = renderTrafficPage({ days: 30, products: [{ product: hostile, series: {}, sources: [] }] });
    expect(html).not.toContain("onerror=alert(1)");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run tests/views-traffic.test.ts
```

Expected: FAIL — cannot resolve `../src/views/traffic.js`.

- [ ] **Step 3: Implement the page**

Create `src/views/traffic.ts`:

```ts
import { escapeHtml, renderPage } from "./render.js";
import type { Product, TrafficSource } from "../../worker/traffic/repository.js";

export interface ProductTraffic {
  product: Product;
  series: Record<string, Array<{ date: string; value: number | null }>>;
  sources: TrafficSource[];
}

export interface TrafficPageInput {
  products: ProductTraffic[];
  days: number;
  appName?: string;
  flash?: string;
}

const TIER_LABEL: Record<string, string> = {
  cloudflare_zone: "Cloudflare",
  app_endpoint: "App endpoint"
};

const METRIC_TIER: Record<string, string> = {
  pageviews: "cloudflare_zone",
  unique_visitors: "cloudflare_zone",
  requests: "cloudflare_zone",
  signups: "app_endpoint",
  plays: "app_endpoint",
  sessions: "app_endpoint",
  returning_users: "app_endpoint"
};

// Hand-rolled inline SVG. No chart library, so nothing new to load and nothing
// to break under the Worker's asset serving.
// A null value is a gap and is never interpolated: drawing through it would
// claim data that was never collected.
export function sparkline(points: Array<{ date: string; value: number | null }>): string {
  const width = 320;
  const height = 56;
  const known = points.filter((p): p is { date: string; value: number } => p.value !== null);

  if (known.length === 0) {
    return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" role="img" aria-label="No data">
      <text x="4" y="32" font-size="12" fill="currentColor" opacity="0.5">No data</text></svg>`;
  }

  const max = Math.max(...known.map((p) => p.value));
  const min = Math.min(...known.map((p) => p.value));
  const span = max - min || 1;
  const step = points.length > 1 ? width / (points.length - 1) : 0;

  const xy = (index: number, value: number) => ({
    x: Math.round(index * step * 10) / 10,
    y: Math.round((height - 6 - ((value - min) / span) * (height - 12)) * 10) / 10
  });

  // Split into runs of consecutive known values. Each run of two or more
  // becomes a polyline; a lone point becomes a dot.
  const runs: Array<Array<{ x: number; y: number }>> = [];
  let run: Array<{ x: number; y: number }> = [];
  points.forEach((point, index) => {
    if (point.value === null) {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push(xy(index, point.value));
  });
  if (run.length > 0) runs.push(run);

  const shapes = runs
    .map((segment) =>
      segment.length === 1
        ? `<circle cx="${segment[0].x}" cy="${segment[0].y}" r="2.5" fill="var(--accent)" />`
        : `<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${segment.map((p) => `${p.x},${p.y}`).join(" ")}" />`
    )
    .join("");

  const label = `${points[0].date} to ${points[points.length - 1].date}, high ${max}, low ${min}`;
  return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">${shapes}</svg>`;
}

function metricBlock(metric: string, points: Array<{ date: string; value: number | null }>): string {
  const known = points.filter((p) => p.value !== null);
  const gaps = points.length - known.length;
  const total = known.reduce((sum, p) => sum + (p.value ?? 0), 0);
  const tier = TIER_LABEL[METRIC_TIER[metric] ?? ""] ?? "Unknown tier";

  return `
    <div style="padding: 12px 0; border-bottom: 1px solid var(--line);">
      <div style="display:flex; justify-content:space-between; align-items:baseline; gap:12px;">
        <strong>${escapeHtml(metric)}</strong>
        <span>
          <span class="pill">${escapeHtml(tier)}</span>
          ${gaps > 0 ? `<span class="pill gap">${gaps} day${gaps === 1 ? "" : "s"} with no data</span>` : ""}
        </span>
      </div>
      <p class="stat" style="margin:6px 0;">${known.length === 0 ? "No data" : total.toLocaleString("en-US")}</p>
      ${sparkline(points)}
    </div>`;
}

function sourceBlock(sources: TrafficSource[]): string {
  if (sources.length === 0) {
    return `<p class="muted">No traffic source is configured for this product yet.</p>`;
  }

  return `<table class="table">
    <thead><tr><th>Source</th><th>Tier</th><th>Last data</th><th>State</th></tr></thead>
    <tbody>
      ${sources
        .map(
          (source) => `<tr>
            <td>${escapeHtml(source.label || source.id)}</td>
            <td>${escapeHtml(TIER_LABEL[source.kind] ?? source.kind)}</td>
            <td class="mono">${escapeHtml(source.lastPolledAt ?? "never")}</td>
            <td>${source.lastError ? `<span class="pill error">${escapeHtml(source.lastError)}</span>` : `<span class="pill success">ok</span>`}</td>
          </tr>`
        )
        .join("")}
    </tbody>
  </table>`;
}

export function renderTrafficPage(input: TrafficPageInput): string {
  const body = input.products
    .map((entry) => {
      const metrics = Object.keys(entry.series).sort();
      return `
        <article class="card" style="margin-bottom: 18px;">
          <div style="display:flex; justify-content:space-between; align-items:baseline; gap:12px;">
            <h2>${escapeHtml(entry.product.name)}</h2>
            <a class="mono" href="${escapeHtml(entry.product.url)}">${escapeHtml(entry.product.url)}</a>
          </div>
          ${metrics.length === 0 ? `<p class="muted">No metrics recorded in the last ${input.days} days.</p>` : ""}
          ${metrics.map((metric) => metricBlock(metric, entry.series[metric])).join("")}
          <h3 style="margin-top:16px;">Sources</h3>
          ${sourceBlock(entry.sources)}
        </article>`;
    })
    .join("");

  return renderPage({
    title: "Traffic",
    active: "/traffic",
    appName: input.appName,
    flash: input.flash,
    body: `<p class="muted">Last ${input.days} days. Cloudflare owns traffic metrics; app endpoints own product metrics. A day with no data is marked, never drawn as zero.</p>${body}`
  });
}
```

- [ ] **Step 4: Let the Worker build include the new view**

Edit `worker/tsconfig.json`, adding `"../src/views/traffic.ts"` to the `include` array.

- [ ] **Step 5: Add the route**

In `worker/app.ts`, add the import:

```ts
import { renderTrafficPage } from "../src/views/traffic.js";
```

Add the route beside the other page routes:

```ts
    if (request.method === "GET" && path === "/traffic") {
      const traffic = new TrafficRepository(this.env.DB);
      const days = 30;
      const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      const allSources = await traffic.listActiveSources();

      const products = [];
      for (const product of await traffic.listProducts()) {
        const metrics = [...new Set((await traffic.listDaily(product.id, since)).map((p) => p.metric))];
        const series: Record<string, Array<{ date: string; value: number | null }>> = {};
        for (const metric of metrics) {
          series[metric] = await traffic.seriesFor(product.id, metric, since);
        }
        products.push({ product, series, sources: allSources.filter((s) => s.productId === product.id) });
      }

      return html(renderTrafficPage({ appName, products, days, flash: url.searchParams.get("flash") ?? undefined }));
    }
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
npx vitest run tests/views-traffic.test.ts && npm run worker:check && npm test
```

Expected: 12 pass, no type errors, whole suite green.

- [ ] **Step 7: Look at it**

```bash
npx wrangler dev --local --port 8788 &
sleep 6 && open http://localhost:8788/traffic
```

Check three things by eye: the gap pill appears for a day with no data, a failing source shows its error text rather than an empty chart, and the page does not scroll sideways at a narrow window width. Then `kill %1`.

- [ ] **Step 8: Commit**

```bash
git add src/views/traffic.ts worker/app.ts worker/tsconfig.json tests/views-traffic.test.ts
git commit -m "$(cat <<'MSG'
feat: add the portfolio traffic page

Hand-rolled inline SVG sparklines, no chart library. A null day breaks the
line rather than being interpolated, so a missing poll is never drawn as a
real measurement.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 11: The products and links pages

**Files:**
- Modify: `src/views/traffic.ts` (add both renderers), `worker/app.ts` (four routes)
- Test: `tests/views-traffic.test.ts` (extend)

**Interfaces:**
- Produces:
  - `renderProductsPage(input: { products: Product[]; appName?: string; flash?: string }): string`
  - `renderLinksPage(input: { links: Array<Link & { clicks: number }>; products: Product[]; appUrl: string; appName?: string; flash?: string }): string`

- [ ] **Step 1: Write the failing test**

Append to `tests/views-traffic.test.ts`:

```ts
import { renderLinksPage, renderProductsPage } from "../src/views/traffic.js";

describe("renderProductsPage", () => {
  it("lists each product with its slug, url, and status", () => {
    const html = renderProductsPage({ products: [product] });
    expect(html).toContain("quirky");
    expect(html).toContain("https://quirky.gg");
    expect(html).toContain("active");
  });

  it("offers a form to add a product", () => {
    const html = renderProductsPage({ products: [] });
    expect(html).toContain('action="/products"');
    expect(html).toContain('name="slug"');
    expect(html).toContain('name="url"');
  });

  it("says so when the registry is empty", () => {
    expect(renderProductsPage({ products: [] })).toMatch(/no product/i);
  });
});

describe("renderLinksPage", () => {
  const link = {
    id: "l1", code: "mkt_abc123", productId: "prod_quirky", contentRef: "draft:2e39",
    destinationUrl: "https://quirky.gg/apps/cosmic", utmSource: "threads", utmMedium: "social",
    utmCampaign: "orbit", utmContent: "", createdAt: "2026-08-31T00:00:00.000Z", clicks: 7
  };

  it("shows the full short URL a post would carry", () => {
    const html = renderLinksPage({ links: [link], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain("https://flywheel.example/r/mkt_abc123");
  });

  it("shows the click count", () => {
    const html = renderLinksPage({ links: [link], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain("7");
  });

  it("offers a create form scoped to the known products", () => {
    const html = renderLinksPage({ links: [], products: [product], appUrl: "https://flywheel.example" });
    expect(html).toContain('action="/links"');
    expect(html).toContain('value="prod_quirky"');
  });

  it("says so when no link exists yet", () => {
    expect(renderLinksPage({ links: [], products: [product], appUrl: "https://x" })).toMatch(/no link/i);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```bash
npx vitest run tests/views-traffic.test.ts
```

Expected: FAIL — `renderProductsPage` is not exported.

- [ ] **Step 3: Implement both renderers**

Append to `src/views/traffic.ts`:

```ts
import type { Link } from "../../worker/links.js";

export function renderProductsPage(input: {
  products: Product[];
  appName?: string;
  flash?: string;
}): string {
  const rows = input.products
    .map(
      (product) => `<tr>
        <td>${escapeHtml(product.name)}</td>
        <td class="mono">${escapeHtml(product.slug)}</td>
        <td><a href="${escapeHtml(product.url)}">${escapeHtml(product.url)}</a></td>
        <td>${escapeHtml(product.status)}</td>
        <td>${escapeHtml(product.locales)}</td>
      </tr>`
    )
    .join("");

  return renderPage({
    title: "Products",
    active: "/products",
    appName: input.appName,
    flash: input.flash,
    body: `
      <article class="card">
        <h2>Registry</h2>
        ${input.products.length === 0 ? `<p class="muted">No product is registered yet.</p>` : ""}
        ${input.products.length === 0 ? "" : `<table class="table">
          <thead><tr><th>Name</th><th>Slug</th><th>URL</th><th>Status</th><th>Locales</th></tr></thead>
          <tbody>${rows}</tbody></table>`}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Add a product</h2>
        <form method="post" action="/products">
          <p><label>Name<br /><input name="name" required /></label></p>
          <p><label>Slug<br /><input name="slug" required pattern="[a-z0-9-]+" /></label></p>
          <p><label>URL<br /><input name="url" type="url" required /></label></p>
          <p><label>Locales<br /><input name="locales" placeholder="en,yue" /></label></p>
          <p><label>Positioning<br /><textarea name="positioning" rows="2"></textarea></label></p>
          <div class="actions"><button class="button" type="submit">Add product</button></div>
        </form>
      </article>`
  });
}

export function renderLinksPage(input: {
  links: Array<Link & { clicks: number }>;
  products: Product[];
  appUrl: string;
  appName?: string;
  flash?: string;
}): string {
  const nameOf = new Map(input.products.map((product) => [product.id, product.name]));

  const rows = input.links
    .map((link) => {
      const shortUrl = `${input.appUrl.replace(/\/$/, "")}/r/${link.code}`;
      return `<tr>
        <td class="mono">${escapeHtml(shortUrl)}</td>
        <td>${escapeHtml(nameOf.get(link.productId) ?? link.productId)}</td>
        <td><a href="${escapeHtml(link.destinationUrl)}">${escapeHtml(link.destinationUrl)}</a></td>
        <td>${escapeHtml([link.utmSource, link.utmMedium, link.utmCampaign].filter(Boolean).join(" / "))}</td>
        <td class="num">${link.clicks.toLocaleString("en-US")}</td>
      </tr>`;
    })
    .join("");

  return renderPage({
    title: "Links",
    active: "/links",
    appName: input.appName,
    flash: input.flash,
    body: `
      <article class="card">
        <h2>Tagged short links</h2>
        <p class="muted">Clicks are the one signal every channel gives, including the channels with no API.</p>
        ${input.links.length === 0 ? `<p class="muted">No link has been created yet.</p>` : `<table class="table">
          <thead><tr><th>Short URL</th><th>Product</th><th>Destination</th><th>UTM</th><th class="num">Clicks</th></tr></thead>
          <tbody>${rows}</tbody></table>`}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Create a link</h2>
        <form method="post" action="/links">
          <p><label>Product<br /><select name="productId" required>
            ${input.products.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`).join("")}
          </select></label></p>
          <p><label>Destination URL<br /><input name="destinationUrl" type="url" required /></label></p>
          <p><label>Content reference<br /><input name="contentRef" placeholder="draft:2e3908e3" /></label></p>
          <p><label>utm_source<br /><input name="utmSource" placeholder="threads" /></label></p>
          <p><label>utm_medium<br /><input name="utmMedium" placeholder="social" /></label></p>
          <p><label>utm_campaign<br /><input name="utmCampaign" placeholder="orbit" /></label></p>
          <div class="actions"><button class="button" type="submit">Create link</button></div>
        </form>
      </article>`
  });
}
```

- [ ] **Step 4: Add the four routes**

In `worker/app.ts`, add the imports:

```ts
import { renderLinksPage, renderProductsPage, renderTrafficPage } from "../src/views/traffic.js";
```

Add beside the other page routes:

```ts
    if (request.method === "GET" && path === "/products") {
      return html(renderProductsPage({
        appName,
        products: await new TrafficRepository(this.env.DB).listProducts(),
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }

    if (request.method === "POST" && path === "/products") {
      const fields = await form(request);
      const slug = String(fields.slug ?? "").trim();
      if (!/^[a-z0-9-]+$/.test(slug)) return redirect("/products?flash=Slug%20must%20be%20lowercase%20letters%2C%20digits%2C%20or%20hyphens.");
      const now = new Date().toISOString();
      await this.env.DB.prepare(
        `INSERT INTO products (id, slug, name, url, status, positioning, icp, locales, asset_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, '', ?, '', ?, ?)`
      ).bind(
        crypto.randomUUID(), slug, String(fields.name ?? slug), String(fields.url ?? ""),
        String(fields.positioning ?? ""), String(fields.locales ?? ""), now, now
      ).run();
      return redirect("/products?flash=Product%20added.");
    }

    if (request.method === "GET" && path === "/links") {
      const linkRepo = new LinkRepository(this.env.DB);
      return html(renderLinksPage({
        appName,
        links: await linkRepo.listLinks(),
        products: await new TrafficRepository(this.env.DB).listProducts(),
        appUrl: this.env.APP_URL,
        flash: url.searchParams.get("flash") ?? undefined
      }));
    }

    if (request.method === "POST" && path === "/links") {
      const fields = await form(request);
      const link = await new LinkRepository(this.env.DB).createLink({
        productId: String(fields.productId ?? ""),
        destinationUrl: String(fields.destinationUrl ?? ""),
        contentRef: String(fields.contentRef ?? ""),
        utmSource: String(fields.utmSource ?? ""),
        utmMedium: String(fields.utmMedium ?? ""),
        utmCampaign: String(fields.utmCampaign ?? "")
      });
      return redirect(`/links?flash=Created%20${encodeURIComponent(link.code)}`);
    }
```

- [ ] **Step 5: Run the whole suite**

```bash
npm test && npm run worker:check
```

Expected: everything green.

- [ ] **Step 6: Exercise both forms locally**

```bash
npx wrangler dev --local --port 8788 &
sleep 6 && open http://localhost:8788/products
```

Add a product, then create a link for it on `/links`, then follow the short URL and confirm the click count rises. Then `kill %1`.

- [ ] **Step 7: Commit**

```bash
git add src/views/traffic.ts worker/app.ts tests/views-traffic.test.ts
git commit -m "$(cat <<'MSG'
feat: add the products registry and links pages

Both are plain server-rendered forms over the existing card and table styles.
The links page shows the full short URL a post would carry, so it can be
copied straight into a draft.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P5Px6s2cRTRPCwjDYam3v9
MSG
)"
```

---

## Task 12: Deploy and verify against the live Worker

**Files:**
- No source changes.

- [ ] **Step 1: Confirm the protected names are untouched**

```bash
grep -n '"name"\|database_name\|"queue"' wrangler.jsonc
```

Expected: `"name": "threads-autoposter"`, `"database_name": "threads-autoposter"`, `threads-autoposter-publish`, `threads-autoposter-publish-dlq`. If any of these changed, revert them before deploying. Deploying a renamed Worker creates a second Worker whose cron publishes duplicates to the live account.

- [ ] **Step 2: Confirm dry-run is still on**

```bash
npx wrangler d1 execute threads-autoposter --remote --command "SELECT dry_run_mode FROM settings LIMIT 1"
```

Expected: `1`. Phase 1 adds no publish path, so this must not have changed. If it reads `0`, stop and ask the operator — publishing without per-post approval violates the standing hard rule.

- [ ] **Step 3: Run everything one last time**

```bash
npm test && npm run worker:check
```

- [ ] **Step 4: Deploy**

```bash
npx wrangler deploy
```

- [ ] **Step 5: Verify the live pages**

```bash
BASE=https://threads-autoposter.rxlab.workers.dev
curl -s -o /dev/null -w "healthz %{http_code}\n" $BASE/healthz
for page in / /traffic /products /links /drafts /schedules /history /settings; do
  curl -s -o /dev/null -w "$page %{http_code}\n" "$BASE$page"
done
```

Expected: `200` for every page.

- [ ] **Step 6: Verify the nine live drafts survived**

```bash
npx wrangler d1 execute threads-autoposter --remote \
  --command "SELECT COUNT(*) AS n FROM drafts WHERE generation_detail LIKE 'orbit-handoff%'"
```

Expected: the same count as before phase 1 started. Compare against the number the Task 1 migration test asserts.

- [ ] **Step 7: Wait for the first real poll and check it**

The cron runs every minute; `shouldPollNow` gates the actual fetch to hourly. After roughly an hour:

```bash
npx wrangler d1 execute threads-autoposter --remote \
  --command "SELECT id, last_polled_at, last_error FROM traffic_sources"
npx wrangler d1 execute threads-autoposter --remote \
  --command "SELECT date, metric, value FROM traffic_daily ORDER BY date DESC LIMIT 10"
```

Expected: `src_quirky_zone` has a `last_polled_at` and a null `last_error`, and `traffic_daily` holds pageview rows. If `last_error` is set, read it — it names the exact cause, which is the whole point of storing it.

- [ ] **Step 8: Merge**

Only after Step 7 passes and the operator has confirmed Render is gone.

```bash
git checkout main && git merge --no-ff phase-1-traffic
git push origin main
```

Pushing is now safe: `render.yaml` was deleted in Task 2, so no Render autodeploy can fire.

---

## Self-Review

**1. Spec coverage.**

| Spec section | Covered by |
|---|---|
| §5 `products` | Task 4 |
| §5 `traffic_sources`, `traffic_daily` | Task 4, Task 5 |
| §5 `links`, `link_clicks` | Task 8 |
| §6 two tiers, Cloudflare owns traffic metrics | Task 3, Task 6 |
| §6 app endpoint contract, `by_attribution` | Task 6, Task 8 |
| §6 metric-ownership rejection | Task 3, Task 5 |
| §6 hourly poll, re-fetch today and yesterday | Task 7 |
| §6 failure never renders as zero, `last_error` | Task 5, Task 7, Task 10 |
| §6 one source failing does not block others | Task 7 |
| §8 clicks as the universal signal | Task 8 |
| §9.1 commit the Cloudflare migration first | Task 0 |
| §9.2 retire Render before the first new table | Prerequisite P1, Task 2 |
| §9.3 additive schema only | Task 4, Task 8 |
| §10 unit tests for pure logic | Tasks 3, 8 |
| §10 contract tests against fixtures | Task 6 |
| §10 migration test, nine drafts survive | Task 1, Task 12 Step 6 |
| §11 partial rename respected | Global Constraints, Task 9 Step 6, Task 12 Step 1 |
| §12 phase 1 scope | Whole plan |
| Portfolio traffic dashboard | Tasks 9, 10, 11 |

**Deliberately out of scope, and why.**

- **§5 `outcomes`, `campaigns`, `playbooks`, `plays`, `channels`.** Phases 2 and 3. Each gets its own plan.
- **§9.4 backfill the nine Quirky drafts into a retroactive play.** Needs `plays`, which is phase 3. The drafts are preserved and the product row exists, so the backfill has somewhere to land.
- **§9.5 encode draft-only in the schema.** The approval constraint belongs with `channels` in phase 2, per §12. Phase 1 adds no publish path, so the rule is not weakened — Task 12 Step 2 verifies dry-run is still on.
- **§5 migrate `geo_signals` into `traffic_daily`.** The spec says keep `geo_signals` until its data is migrated. Phase 1 keeps it and asserts so in a test. The migration is a follow-up.
- **`quirky.gg/_marketing/stats` itself.** It lives in the Quirky repo, not this one. Task 7 Step 8 registers the source inactive until that handler exists.

**2. Placeholder scan.** No "TBD", no "add error handling", no "similar to Task N". Every code step carries the real code. The one open item is flagged, not hidden: Task 6 Step 1 requires recording the Cloudflare fixture from a live call, and says to mark the test `it.todo` rather than assert against invented data if the token is not yet available.

**3. Type consistency.** Checked across tasks: `DailyPoint` is defined in `worker/traffic/repository.ts` and imported by both pollers and `poll.ts`. `TrafficTier` is defined once in `metrics.ts` and reused as the `kind` and `source` type. `FetchLike` is exported from `cloudflare.ts` and imported by `app-endpoint.ts` and `poll.ts`. `Product` and `TrafficSource` are exported from `repository.ts` and consumed by `src/views/traffic.ts`. `Link` is exported from `worker/links.ts` and consumed by `renderLinksPage`. `escapeHtml` and `renderPage` are exported from `render.ts` in Task 9, before Task 10 imports them.

**One import-direction note for the implementer.** `src/views/traffic.ts` imports types from `worker/traffic/repository.ts` and `worker/links.ts`, so a view file depends on Worker code. That inverts the existing direction, where `worker/` imports from `src/`. It is type-only and therefore erased at build time. If it causes a circular-import problem, move `Product`, `TrafficSource`, and `Link` into `src/types/domain.ts` and import them from there in both places. Do not solve it by duplicating the interfaces.
