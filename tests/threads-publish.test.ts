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
function fakeThreads(publishOutcomes: Array<"ok" | "missing" | "expired">, mediaContentType?: string) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const fetcher = async (input: URL | RequestInfo, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    if (mediaContentType && init?.method === "HEAD") {
      return new Response(null, { status: 200, headers: { "content-type": mediaContentType } });
    }
    if (url.endsWith("/me/threads")) {
      if (init?.body) bodies.push(String(init.body));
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
    // GET /{containerId}?fields=status,error_message while polling for the container to settle.
    if (url.includes("fields=status")) {
      return new Response(JSON.stringify({ status: "FINISHED" }), { status: 200 });
    }
    // GET /{postId} for the permalink.
    return new Response(JSON.stringify({ id: "post-1", permalink: "https://threads.net/p/1" }), { status: 200 });
  };
  return { fetcher: fetcher as unknown as typeof fetch, calls, bodies };
}

const publishCalls = (calls: string[]) => calls.filter((c) => c.endsWith("/me/threads_publish")).length;

describe("publishing a text post through a container that Meta has not settled yet", () => {
  it("retries the publish and succeeds on the second attempt", async () => {
    const { fetcher, calls } = fakeThreads(["missing", "ok"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    const result = await client.publishThread("tok", ["hello"], undefined, "Games");

    expect(result.postId).toBe("post-1");
    expect(publishCalls(calls)).toBe(2);
    // The container is created once. A retry must reuse it, never post twice.
    expect(calls.filter((c) => c.endsWith("/me/threads")).length).toBe(1);
  });

  it("gives up after the retries run out and names the endpoint that failed", async () => {
    const { fetcher, calls } = fakeThreads(["missing", "missing", "missing", "missing"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await expect(client.publishThread("tok", ["hello"], undefined, "Games")).rejects.toThrow(/me\/threads_publish/);
    expect(publishCalls(calls)).toBe(3);
  });

  it("does not retry an error that is not the container race", async () => {
    const { fetcher, calls } = fakeThreads(["expired"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await expect(client.publishThread("tok", ["hello"], undefined, "Games")).rejects.toThrow(/Session has expired/);
    expect(publishCalls(calls)).toBe(1);
  });
});

describe("every post must carry a topic tag", () => {
  it("rejects publishing without a topic tag before calling Meta", async () => {
    const { fetcher, calls } = fakeThreads(["ok"]);
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await expect(client.publishThread("tok", ["hello"], undefined, "")).rejects.toThrow(/topicTag/);
    expect(calls.length).toBe(0);
  });
});

describe("attaching media to a post", () => {
  it("sends media_type IMAGE and image_url for a still image, not video_url", async () => {
    const { fetcher, bodies } = fakeThreads(["ok"], "image/png");
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await client.publishThread("tok", ["hello"], "https://example.com/og/hub.png", "Games");

    const createBody = new URLSearchParams(bodies[0]);
    expect(createBody.get("media_type")).toBe("IMAGE");
    expect(createBody.get("image_url")).toBe("https://example.com/og/hub.png");
    expect(createBody.get("video_url")).toBeNull();
  });

  it("still sends media_type VIDEO and video_url for a video clip", async () => {
    const { fetcher, bodies } = fakeThreads(["ok"], "video/mp4");
    const client = new WorkerThreadsClient(env, fetcher, async () => {});

    await client.publishThread("tok", ["hello"], "https://example.com/clip.mp4", "Games");

    const createBody = new URLSearchParams(bodies[0]);
    expect(createBody.get("media_type")).toBe("VIDEO");
    expect(createBody.get("video_url")).toBe("https://example.com/clip.mp4");
    expect(createBody.get("image_url")).toBeNull();
  });
});
