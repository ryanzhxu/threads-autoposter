import { describe, expect, it } from "vitest";
import { AnthropicEngagementClient } from "../worker/engagement/anthropic.js";
import type { Env } from "../worker/types.js";

const env = { ANTHROPIC_API_KEY: "key1" } as Env;
const apps = [{ slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "daily word games" }];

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
  it("returns a one-line summary when the post is interesting, with no draft reply for a showcase post", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true,"summary":"a daily trivia app built with Claude"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenForDigest({ postText: "just shipped a trivia app I built with Claude", apps });
    expect(result).toEqual({ interesting: true, summary: "a daily trivia app built with Claude" });
  });

  it("includes a drafted reply naming one app when the post invites a reply", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true,"summary":"someone asking what you\'ve built with Claude","draftReply":"Built Quirky, a daily word game, with Claude - quirky.gg"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenForDigest({ postText: "what's the coolest thing you've built with Claude?", apps });
    expect(result).toEqual({ interesting: true, summary: "someone asking what you've built with Claude", draftReply: "Built Quirky, a daily word game, with Claude - quirky.gg" });
  });

  it("drops a draft reply that names an app outside the given pool", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true,"summary":"s","draftReply":"Built formfill with Claude"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenForDigest({ postText: "x", apps });
    expect(result).toEqual({ interesting: true, summary: "s" });
  });

  it("treats a malformed response as not interesting rather than throwing", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenForDigest({ postText: "x", apps })).toEqual({ interesting: false });
  });

  it("treats interesting:true with no summary as not interesting", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"interesting":true}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenForDigest({ postText: "x", apps })).toEqual({ interesting: false });
  });
});
