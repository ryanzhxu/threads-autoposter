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

  it("throws with the real error detail on a non-OK response, instead of a silent null", async () => {
    const fetcher = async () => new Response(JSON.stringify({ error: { message: "not found" } }), { status: 400 });
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    await expect(client.resolvePostId("https://www.threads.com/@a/post/GONE")).rejects.toThrow(/not found/);
  });
});
