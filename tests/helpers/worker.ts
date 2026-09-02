import { WorkerApp } from "../../worker/app.js";
import type { Env } from "../../worker/types.js";
import { createTestD1, type TestD1 } from "./d1.js";
import { applyAllMigrations } from "./migrations.js";

export interface TestWorker {
  app: WorkerApp;
  env: Env;
  db: TestD1;
  queueSends: Array<{ jobId: string }>;
  get(path: string, init?: RequestInit): Promise<Response>;
  postForm(path: string, fields: Record<string, string>): Promise<Response>;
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
    THREADS_AUTH_BASE_URL: "https://threads.net/oauth/authorize"
  };

  const env: Env = { ...defaults, ...overrides };
  const app = new WorkerApp(env);

  return {
    app,
    env,
    db,
    queueSends,
    get(path: string, init?: RequestInit): Promise<Response> {
      return app.fetch(new Request(new URL(path, env.APP_URL), init));
    },
    postForm(path: string, fields: Record<string, string>): Promise<Response> {
      return app.fetch(
        new Request(new URL(path, env.APP_URL), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(fields).toString()
        })
      );
    }
  };
}
