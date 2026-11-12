import type { Env } from "../types.js";

/**
 * SocialAPI.ai runs its own Meta app, already granted Advanced Access for
 * threads_content_publish/threads_manage_replies, which is why we don't need
 * Meta App Review on our own app just to send. Whether their Threads grant
 * actually covers replying to an arbitrary stranger's post (vs. only mentions
 * or comments on the connected account's own posts) is unconfirmed - their
 * docs hedge on this specifically for Threads. Verify with a real send before
 * relying on it. This client only wraps the one endpoint this feature needs:
 * posting a reply to a known post id.
 */
export class SocialApiClient {
  constructor(
    private readonly env: Env,
    private readonly fetcher: typeof fetch = fetch.bind(globalThis)
  ) {}

  get configured(): boolean {
    return Boolean(this.env.SOCIALAPI_API_KEY && this.env.SOCIALAPI_ACCOUNT_ID);
  }

  /**
   * postId must be the native Threads post id, not a public URL - SocialAPI's
   * reply endpoint takes the platform's own id directly. Resolving a public URL
   * to that id is unrelated to SocialAPI and still goes through
   * WorkerThreadsClient.resolvePostId (Meta's oEmbed endpoint).
   */
  async publishReply(postId: string, text: string): Promise<{ postId: string; permalink: string }> {
    if (!this.configured) throw new Error("SocialAPI is not configured (missing SOCIALAPI_API_KEY/SOCIALAPI_ACCOUNT_ID)");
    const base = this.env.SOCIALAPI_API_BASE_URL ?? "https://api.social-api.ai";
    const response = await this.fetcher(`${base}/v1/inbox/comments/${encodeURIComponent(postId)}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.env.SOCIALAPI_API_KEY}` },
      body: JSON.stringify({ text, account_id: this.env.SOCIALAPI_ACCOUNT_ID })
    });
    if (!response.ok) throw new Error(`SocialAPI reply failed: ${response.status} ${await response.text()}`);
    // Confirmed response shape per docs.social-api.ai: { comment_id, success } - not { id }.
    const data = (await response.json()) as Record<string, unknown>;
    const replyId = String(data.comment_id ?? "");
    if (!replyId) throw new Error("SocialAPI reply did not return a comment_id");
    return { postId: replyId, permalink: "" };
  }
}
