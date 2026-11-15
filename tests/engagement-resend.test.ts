import { describe, expect, it } from "vitest";
import { ResendClient } from "../worker/engagement/resend.js";
import type { Env } from "../worker/types.js";

const env = { RESEND_API_KEY: "key1" } as Env;

describe("ResendClient", () => {
  it("is not configured without an API key", () => {
    const client = new ResendClient({} as Env);
    expect(client.configured).toBe(false);
  });

  it("sends one email with a one-line bullet per item", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetcher = async (input: URL | RequestInfo, init?: RequestInit) => {
      calls.push({ url: String(input), body: String(init?.body) });
      return new Response(JSON.stringify({ id: "email1" }), { status: 200 });
    };
    const client = new ResendClient(env, fetcher as unknown as typeof fetch);
    await client.sendDigest([
      { postUrl: "https://www.threads.com/@a/post/1", summary: "a trivia app built with Claude" },
      { postUrl: "https://www.threads.com/@b/post/2", summary: "a map app built with GPT" }
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(calls[0].body) as { to: string[]; text: string };
    expect(body.to).toEqual(["ryanxu.dev@gmail.com"]);
    const lines = body.text.trim().split("\n");
    expect(lines).toEqual([
      "- a trivia app built with Claude — https://www.threads.com/@a/post/1",
      "- a map app built with GPT — https://www.threads.com/@b/post/2"
    ]);
  });

  it("appends the drafted reply on the same line, still a single line per item", async () => {
    const calls: Array<{ body: string }> = [];
    const fetcher = async (_input: URL | RequestInfo, init?: RequestInit) => {
      calls.push({ body: String(init?.body) });
      return new Response(JSON.stringify({ id: "email1" }), { status: 200 });
    };
    const client = new ResendClient(env, fetcher as unknown as typeof fetch);
    await client.sendDigest([
      { postUrl: "https://www.threads.com/@a/post/1", summary: "someone asking what you've built with Claude", draftReply: "Built Quirky, a word game, with Claude - quirky.gg" }
    ]);
    const body = JSON.parse(calls[0].body) as { text: string };
    const lines = body.text.trim().split("\n");
    expect(lines).toEqual([
      `- someone asking what you've built with Claude — https://www.threads.com/@a/post/1 — reply: "Built Quirky, a word game, with Claude - quirky.gg"`
    ]);
  });

  it("throws with the real error detail on a non-OK response", async () => {
    const fetcher = async () => new Response("bad request", { status: 400 });
    const client = new ResendClient(env, fetcher as unknown as typeof fetch);
    await expect(client.sendDigest([{ postUrl: "u", summary: "s" }])).rejects.toThrow(/400/);
  });
});
