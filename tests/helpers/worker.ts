import { WorkerApp } from "../../worker/app.js";
import { ADMIN_COOKIE } from "../../worker/admin-gate.js";
import type { Env } from "../../worker/types.js";
import { createTestD1, type TestD1 } from "./d1.js";
import { applyAllMigrations } from "./migrations.js";

export interface TestWorker {
  app: WorkerApp;
  env: Env;
  db: TestD1;
  queueSends: Array<{ jobId: string }>;
  get(path: string, init?: RequestInit): Promise<Response>;
  postForm(path: string, fields: Record<string, string>, extraHeaders?: Record<string, string>): Promise<Response>;
  /** The same request without an admin session, for asserting the gate. */
  getAnonymous(path: string, init?: RequestInit): Promise<Response>;
}

export const TEST_ADMIN_KEY = "test-admin-key";

// admin-gate stores a hash of the key, not the key, so the harness has to
// derive the same value rather than hardcoding one that would silently drift.
async function adminCookieHeader(): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("fw:" + TEST_ADMIN_KEY)
  );
  const token = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${ADMIN_COOKIE}=${token}`;
}

// Every request through get()/postForm() carries an admin session, because
// that is what production does: the dashboard and all its form POSTs sit
// behind the gate. Use getAnonymous() to assert the gate itself.
async function withAdmin(init?: RequestInit): Promise<RequestInit> {
  const headers = new Headers(init?.headers);
  headers.set("Cookie", await adminCookieHeader());
  return { ...init, headers };
}

// A believable Env for every required binding, so a test only needs to
// override the one field it cares about. DRY_RUN_MODE defaults to "true":
// no route exercised through this harness may ever reach a live publish.
export function createTestWorker(overrides?: Partial<Env>): TestWorker {
  const db = createTestD1();
  applyAllMigrations(db);

  const queueSends: Array<{ jobId: string }> = [];

  const defaults: Env = {
    DB: db,
    PUBLISH_QUEUE: {
      send: async (body) => {
        queueSends.push(body);
      }
    },
    ASSETS: { fetch: async () => new Response("stub asset", { status: 200 }) },
    APP_NAME: "Flywheel",
    APP_URL: "https://flywheel.test",
    DEFAULT_TIME_ZONE: "America/Vancouver",
    DRY_RUN_MODE: "true",
    THREADS_SCOPES: "threads_basic,threads_content_publish",
    THREADS_API_BASE_URL: "https://graph.threads.net/v1.0",
    THREADS_AUTH_BASE_URL: "https://threads.net/oauth/authorize",
    ADMIN_KEY: TEST_ADMIN_KEY
  };

  const env: Env = { ...defaults, ...overrides };
  const app = new WorkerApp(env);

  return {
    app,
    env,
    db,
    queueSends,
    async get(path: string, init?: RequestInit): Promise<Response> {
      return app.fetch(new Request(new URL(path, env.APP_URL), await withAdmin(init)));
    },
    getAnonymous(path: string, init?: RequestInit): Promise<Response> {
      return app.fetch(new Request(new URL(path, env.APP_URL), init));
    },
    async postForm(path: string, fields: Record<string, string>, extraHeaders?: Record<string, string>): Promise<Response> {
      return app.fetch(
        new Request(new URL(path, env.APP_URL), await withAdmin({
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", ...extraHeaders },
          body: new URLSearchParams(fields).toString()
        }))
      );
    }
  };
}
