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
