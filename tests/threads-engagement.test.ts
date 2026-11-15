import { describe, expect, it } from "vitest";
import { WorkerThreadsClient } from "../worker/threads.js";
import type { Env } from "../worker/types.js";

const env = {} as Env;

describe("resolvePostId", () => {
  it("extracts the numeric post id embedded in the public post page", async () => {
    const calls: Array<{ url: string; headers: HeadersInit | undefined }> = [];
    const fetcher = async (input: URL | RequestInfo, init?: RequestInit) => {
      calls.push({ url: String(input), headers: init?.headers });
      return new Response('...{"post_id":"3928132987753775252","post_author_id":"1"}...', { status: 200 });
    };
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    const id = await client.resolvePostId("https://www.threads.com/@a/post/ABC123/some-descriptive-slug/");
    expect(id).toBe("3928132987753775252");
    expect(calls[0].url).toBe("https://www.threads.com/@a/post/ABC123/some-descriptive-slug/");
    expect(calls[0].headers).toMatchObject({ "User-Agent": expect.stringContaining("facebookexternalhit") });
  });

  it("returns null for a 404 (post gone or private)", async () => {
    const fetcher = async () => new Response("not found", { status: 404 });
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    expect(await client.resolvePostId("https://www.threads.com/@a/post/GONE")).toBeNull();
  });

  it("returns null when the page loads but no post id is embedded", async () => {
    const fetcher = async () => new Response("<html>no post data here</html>", { status: 200 });
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    expect(await client.resolvePostId("https://www.threads.com/@a/post/WEIRD")).toBeNull();
  });

  it("throws with the real error detail on a non-404 non-OK response", async () => {
    const fetcher = async () => new Response("service unavailable", { status: 503 });
    const client = new WorkerThreadsClient(env, fetcher as unknown as typeof fetch);
    await expect(client.resolvePostId("https://www.threads.com/@a/post/X")).rejects.toThrow(/503/);
  });
});
