import type { Env } from "../types.js";

/**
 * SocialAPI.ai runs its own Meta app, already granted Advanced Access for
 * threads_content_publish/threads_manage_replies - connecting an account through
 * their OAuth inherits that access, so replying to a stranger's post works on
 * their free tier with no Meta App Review on our side. This client only wraps
 * the one endpoint this feature needs: posting a reply to a known post id.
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
    const data = (await response.json()) as Record<string, unknown>;
    const replyId = String(data.id ?? "");
    if (!replyId) throw new Error("SocialAPI reply did not return an id");
    return { postId: replyId, permalink: String(data.permalink ?? "") };
  }
}
