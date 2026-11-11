import { describe, expect, it } from "vitest";
import { AnthropicEngagementClient } from "../worker/engagement/anthropic.js";
import type { Env } from "../worker/types.js";

const env = { ANTHROPIC_API_KEY: "key1" } as Env;
const apps = [{ slug: "quirky", name: "Quirky", url: "https://quirky.gg", positioning: "daily word games" }];

describe("discoverCandidates", () => {
  it("parses the JSON list Claude returns in its final text block", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '```json\n[{"postUrl":"https://www.threads.com/@a/post/1","snippet":"what have you built with Claude?"}]\n```' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([{ postUrl: "https://www.threads.com/@a/post/1", snippet: "what have you built with Claude?" }]);
  });

  it("returns an empty list rather than throwing on a malformed response", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.discoverCandidates()).toEqual([]);
  });
});

describe("screenAndDraft", () => {
  it("drafts a reply naming one app when the post is relevant", async () => {
    const fetcher = async () => new Response(JSON.stringify({
      content: [{ type: "text", text: '{"relevant":true,"appSlug":"quirky","replyText":"built Quirky, a daily word game, with Claude"}' }]
    }), { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    const result = await client.screenAndDraft({ postText: "what's the coolest thing you built with Claude?", apps });
    expect(result).toEqual({ relevant: true, appSlug: "quirky", replyText: "built Quirky, a daily word game, with Claude" });
  });

  it("treats a malformed response as not relevant rather than throwing", async () => {
    const fetcher = async () => new Response("not json", { status: 200 });
    const client = new AnthropicEngagementClient(env, fetcher as unknown as typeof fetch);
    expect(await client.screenAndDraft({ postText: "x", apps })).toEqual({ relevant: false });
  });
});
