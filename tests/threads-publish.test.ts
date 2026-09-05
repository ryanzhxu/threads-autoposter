import { describe, expect, it } from "vitest";
import { WorkerThreadsClient } from "../worker/threads.js";
import type { Env } from "../worker/types.js";

const env = { THREADS_API_BASE_URL: "https://graph.test" } as Env;

/** The exact body Meta returned on the two posts that failed this way in production. */
const CONTAINER_MISSING = JSON.stringify({
  error: { message: "The requested resource does not exist", type: "OAuthException", code: 24, error_subcode: 4279009 }
});

/**
 * Fake Threads endpoints. `publishOutcomes` is consumed one entry per call to
 * /me/threads_publish, so a test can make the first attempt fail and the next succeed.
 */
function fakeThreads(publishOutcomes: Array<"ok" | "missing" | "expired">) {
  const calls: string[] = [];
  const fetcher = async (input: URL | RequestInfo): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/me/threads")) {
      return new Response(JSON.stringify({ id: "container-1" }), { status: 200 });
    }
    if (url.endsWith("/me/threads_publish")) {
      const outcome = publishOutcomes.shift() ?? "ok";
      if (outcome === "missing") return new Response(CONTAINER_MISSING, { status: 400 });
      if (outcome === "expired") {
        return new Response(JSON.stringify({ error: { message: "Session has expired", type: "OAuthException", code: 190 } }), { status: 400 });
      }
      return new Response(JSON.stringify({ id: "post-1" }), { status: 200 });
    }
    // GET /{postId} for the permalink.
    return new Response(JSON.stringify({ id: "post-1", permalink: "https://threads.net/p/1" }), { status: 200 });
  };
  return { fetcher: fetcher as unknown as typeof fetch, calls };
}

const publishCalls = (calls: string[]) => calls.filter((c) => c.endsWith("/me/threads_publish")).length;

describe("publishing a text post through a container that Meta has not settled yet", () => {
  it("retries the publish and succeeds on the second attempt", async () => {
    const { fetcher, calls } = fakeThreads(["missing", "ok"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    const result = await client.publishThread("tok", ["hello"]);

    expect(result.postId).toBe("post-1");
    expect(publishCalls(calls)).toBe(2);
    // The container is created once. A retry must reuse it, never post twice.
    expect(calls.filter((c) => c.endsWith("/me/threads")).length).toBe(1);
  });

  it("gives up after the retries run out and names the endpoint that failed", async () => {
    const { fetcher, calls } = fakeThreads(["missing", "missing", "missing", "missing"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await expect(client.publishThread("tok", ["hello"])).rejects.toThrow(/me\/threads_publish/);
    expect(publishCalls(calls)).toBe(3);
  });

  it("does not retry an error that is not the container race", async () => {
    const { fetcher, calls } = fakeThreads(["expired"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await expect(client.publishThread("tok", ["hello"])).rejects.toThrow(/Session has expired/);
    expect(publishCalls(calls)).toBe(1);
  });
});
