import { describe, expect, it } from "vitest";
import { SocialApiClient } from "../worker/engagement/socialapi.js";
import type { Env } from "../worker/types.js";

const env = { SOCIALAPI_API_KEY: "sapi_key1", SOCIALAPI_ACCOUNT_ID: "acc_1" } as Env;

describe("SocialApiClient.configured", () => {
  it("is false when the API key or account id is missing", () => {
    expect(new SocialApiClient({} as Env).configured).toBe(false);
    expect(new SocialApiClient({ SOCIALAPI_API_KEY: "k" } as Env).configured).toBe(false);
    expect(new SocialApiClient({ SOCIALAPI_ACCOUNT_ID: "a" } as Env).configured).toBe(false);
  });

  it("is true once both are set", () => {
    expect(new SocialApiClient(env).configured).toBe(true);
  });
});

describe("SocialApiClient.publishReply", () => {
  it("posts to the reply endpoint with the bearer token, account id, and text", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher = async (input: URL | RequestInfo, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      // Confirmed against the real docs (docs.social-api.ai/api-reference/inbox-comments/reply-to-a-comment):
      // the success response is { comment_id, success }, not { id }.
      return new Response(JSON.stringify({ comment_id: "sapi_cmt_abc123", success: true }), { status: 200 });
    };
    const client = new SocialApiClient(env, fetcher as unknown as typeof fetch);

    const result = await client.publishReply("17800000000000000", "built Quirky with Claude");

    expect(result.postId).toBe("sapi_cmt_abc123");
    expect(calls[0].url).toBe("https://api.social-api.ai/v1/inbox/comments/17800000000000000");
    expect(calls[0].init?.headers).toMatchObject({ authorization: "Bearer sapi_key1" });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ text: "built Quirky with Claude", account_id: "acc_1" });
  });

  it("throws when not configured, without making a network call", async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response("{}", { status: 200 });
    };
    const client = new SocialApiClient({} as Env, fetcher as unknown as typeof fetch);

    await expect(client.publishReply("1", "text")).rejects.toThrow(/not configured/i);
    expect(called).toBe(false);
  });

  it("throws on a non-OK response", async () => {
    const fetcher = async () => new Response(JSON.stringify({ error: "permission_missing" }), { status: 403 });
    const client = new SocialApiClient(env, fetcher as unknown as typeof fetch);

    await expect(client.publishReply("1", "text")).rejects.toThrow(/403/);
  });

  it("throws when the response has no comment_id", async () => {
    const fetcher = async () => new Response(JSON.stringify({ success: true }), { status: 200 });
    const client = new SocialApiClient(env, fetcher as unknown as typeof fetch);

    await expect(client.publishReply("1", "text")).rejects.toThrow(/did not return a comment_id/i);
  });
});
