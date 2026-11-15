import { describe, expect, it } from "vitest";
import { AnthropicEngagementClient } from "../worker/engagement/anthropic.js";
import type { Env } from "../worker/types.js";

const env = { ANTHROPIC_API_KEY: "key1" } as Env;

describe("discoverCandidates", () => {
  it("parses the JSON list Claude returns in its final text block", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '```json\n[{"postUrl":"https://www.threads.com/@a/post/1","snippet":"look what I built with Claude"}]\n```' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([{ postUrl: "https://www.threads.com/@a/post/1", snippet: "look what I built with Claude" }]);
  });

  it("returns an empty list rather than throwing on a malformed response", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([]);
  });
});

describe("screenForDigest", () => {
  it("returns a one-line summary when the post is interesting", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true,"summary":"a daily trivia app built with Claude"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenForDigest({ postText: "just shipped a trivia app I built with Claude" });
    expect(result).toEqual({ interesting: true, summary: "a daily trivia app built with Claude" });
  });

  it("treats a malformed response as not interesting rather than throwing", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenForDigest({ postText: "x" })).toEqual({ interesting: false });
  });

  it("treats interesting:true with no summary as not interesting", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenForDigest({ postText: "x" })).toEqual({ interesting: false });
  });
});
