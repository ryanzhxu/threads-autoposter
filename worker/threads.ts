import type { AsyncThreadsPublisher } from "../src/ports/async-publishing.js";
import type { Env } from "./types.js";

/**
 * Meta answers threads_publish with "The requested resource does not exist"
 * (code 24 / subcode 4279009) for a container it accepted a moment earlier.
 * Media posts never see it, because awaitContainerReady polls the container
 * first. Text posts publish straight away and lose the race.
 */
const CONTAINER_NOT_SETTLED_SUBCODE = 4279009;
const PUBLISH_ATTEMPTS = 3;

type ProviderError = Error & { status?: number; subcode?: number };

/** The endpoint rides in the message. Without it a 400 names no call to look at. */
function providerError(status: number, body: string, endpoint: string): ProviderError {
  let detail = body;
  let subcode: number | undefined;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; type?: string; code?: number; error_subcode?: number } };
    const error = parsed.error;
    if (error) {
      detail = [error.message, error.type, error.code, error.error_subcode].filter(Boolean).join(" ");
      subcode = error.error_subcode;
    }
  } catch {
    // keep the raw response body
  }
  const result = new Error(`Threads API ${status} on ${endpoint}: ${detail}`) as ProviderError;
  result.status = status;
  result.subcode = subcode;
  return result;
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export class WorkerThreadsClient implements AsyncThreadsPublisher {
  // fetch must stay bound to the global scope. Held as an instance property and called
  // as this.fetcher(...), the runtime rebinds `this` to the client and Workers throws
  // "Illegal invocation". Binding here keeps the fetcher injectable for tests.
  constructor(
    private readonly env: Env,
    private readonly fetcher: typeof fetch = fetch.bind(globalThis),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  ) {}

  private get configured(): boolean {
    return Boolean(this.env.THREADS_APP_ID && this.env.THREADS_APP_SECRET && this.env.THREADS_REDIRECT_URI);
  }

  /** `APP_ID|APP_SECRET` app-token shorthand, for calls that act on someone else's post and have no user token to use. */
  private appToken(): string {
    if (!this.env.THREADS_APP_ID || !this.env.THREADS_APP_SECRET) throw new Error("Threads app configuration is incomplete");
    return `TH|${this.env.THREADS_APP_ID}|${this.env.THREADS_APP_SECRET}`;
  }

  buildAuthUrl(state: string): string {
    if (!this.configured) throw new Error("Threads app configuration is incomplete");
    const url = new URL(this.env.THREADS_AUTH_BASE_URL);
    url.searchParams.set("client_id", this.env.THREADS_APP_ID as string);
    url.searchParams.set("redirect_uri", this.env.THREADS_REDIRECT_URI as string);
    url.searchParams.set("scope", this.env.THREADS_SCOPES);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async exchangeCode(code: string): Promise<{ access_token: string }> {
    if (!this.configured) throw new Error("Threads app configuration is incomplete");
    const response = await this.fetcher(`${this.env.THREADS_API_BASE_URL}/oauth/access_token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.env.THREADS_APP_ID as string, client_secret: this.env.THREADS_APP_SECRET as string, grant_type: "authorization_code", redirect_uri: this.env.THREADS_REDIRECT_URI as string, code })
    });
    if (!response.ok) throw providerError(response.status, await response.text(), "/oauth/access_token");
    return (await json(response)) as { access_token: string };
  }

  /**
   * Trade the one-hour token from the OAuth callback for a 60-day one.
   * Threads short-lived tokens expire an hour after issue, so without this the very
   * first scheduled post after connecting fails with OAuthException 190.
   */
  async exchangeForLongLivedToken(shortLivedToken: string): Promise<{ access_token: string; expires_in: number }> {
    const url = new URL(`${this.env.THREADS_API_BASE_URL}/access_token`);
    url.searchParams.set("grant_type", "th_exchange_token");
    url.searchParams.set("client_secret", this.env.THREADS_APP_SECRET as string);
    url.searchParams.set("access_token", shortLivedToken);
    const response = await this.fetcher(url, { method: "GET" });
    if (!response.ok) throw providerError(response.status, await response.text(), "/access_token");
    const data = await json(response);
    const token = String(data.access_token ?? "");
    if (!token) throw new Error("Long-lived token exchange returned no access_token");
    return { access_token: token, expires_in: Number(data.expires_in ?? 0) };
  }

  /** Extend a long-lived token. Valid once the token is at least 24 hours old. */
  async refreshLongLivedToken(longLivedToken: string): Promise<{ access_token: string; expires_in: number }> {
    const url = new URL(`${this.env.THREADS_API_BASE_URL}/refresh_access_token`);
    url.searchParams.set("grant_type", "th_refresh_token");
    url.searchParams.set("access_token", longLivedToken);
    const response = await this.fetcher(url, { method: "GET" });
    if (!response.ok) throw providerError(response.status, await response.text(), "/refresh_access_token");
    const data = await json(response);
    const token = String(data.access_token ?? "");
    if (!token) throw new Error("Token refresh returned no access_token");
    return { access_token: token, expires_in: Number(data.expires_in ?? 0) };
  }

  async getProfile(accessToken: string): Promise<{ id: string; username?: string; name?: string; [key: string]: unknown }> {
    const url = new URL(`${this.env.THREADS_API_BASE_URL}/me`);
    url.searchParams.set("fields", "id,username,name,threads_profile_picture_url");
    url.searchParams.set("access_token", accessToken);
    const response = await this.fetcher(url, { method: "GET" });
    if (!response.ok) throw providerError(response.status, await response.text(), "/me");
    return (await json(response)) as { id: string; username?: string; name?: string; [key: string]: unknown };
  }

  /**
   * Confirm a media URL really serves media before handing it to Meta, and report
   * which kind it is so the caller knows whether to send video_url or image_url.
   * Cloudflare Pages answers unknown paths with index.html and HTTP 200 rather than
   * a 404, so a mistyped filename would send Meta a web page and fail the container
   * with an error that names nothing useful. Fail here instead, where the cause is clear.
   */
  private async assertMediaReachable(mediaUrl: string): Promise<"video" | "image"> {
    let response: Response;
    try {
      response = await this.fetcher(mediaUrl, { method: "HEAD" });
    } catch (cause) {
      throw new Error(`Media URL unreachable: ${mediaUrl} (${cause instanceof Error ? cause.message : String(cause)})`);
    }
    if (!response.ok) {
      throw new Error(`Media URL returned HTTP ${response.status}: ${mediaUrl}`);
    }
    const type = response.headers.get("content-type") ?? "";
    if (type.startsWith("video/")) return "video";
    if (type.startsWith("image/")) return "image";
    throw new Error(`Media URL served "${type}" instead of video/* or image/*: ${mediaUrl}. The host is probably returning a fallback page for a path that does not exist.`);
  }

  /** Poll a media container until Meta finishes transcoding. Text containers skip this. */
  private async awaitContainerReady(accessToken: string, containerId: string): Promise<void> {
    const deadline = Date.now() + 90_000;
    let delayMs = 2_000;
    while (Date.now() < deadline) {
      const statusUrl = new URL(`${this.env.THREADS_API_BASE_URL}/${containerId}`);
      statusUrl.searchParams.set("fields", "status,error_message");
      statusUrl.searchParams.set("access_token", accessToken);
      const response = await this.fetcher(statusUrl, { method: "GET" });
      if (!response.ok) throw providerError(response.status, await response.text(), "/{container-id}");
      const data = await json(response);
      const status = String(data.status ?? "");
      if (status === "FINISHED") return;
      if (status === "ERROR" || status === "EXPIRED") {
        throw new Error(`Threads container ${status}: ${String(data.error_message ?? "no detail")}`);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 1.5, 8_000);
    }
    throw new Error(`Threads container ${containerId} did not reach FINISHED within 90s`);
  }

  /**
   * Publish one container, retrying only the settle race.
   * The container was not found, so nothing was posted, which makes another attempt
   * with the same creation_id safe. Every other error is the caller's to see at once.
   */
  private async publishContainer(accessToken: string, containerId: string): Promise<string> {
    let lastError: ProviderError | undefined;
    for (let attempt = 1; attempt <= PUBLISH_ATTEMPTS; attempt += 1) {
      const response = await this.fetcher(`${this.env.THREADS_API_BASE_URL}/me/threads_publish`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ creation_id: containerId, access_token: accessToken }) });
      if (response.ok) {
        const data = await json(response);
        const postId = String(data.id ?? "");
        if (!postId) throw new Error("Threads publish did not return a post id");
        return postId;
      }
      const error = providerError(response.status, await response.text(), "/me/threads_publish");
      if (error.subcode !== CONTAINER_NOT_SETTLED_SUBCODE) throw error;
      lastError = error;
      if (attempt < PUBLISH_ATTEMPTS) await this.sleep(attempt * 2_000);
    }
    throw lastError as ProviderError;
  }

  /**
   * topicTag is sent as Meta's `topic_tag` parameter, which is the documented preferred
   * method. Inline #hashtags in the body are "kept for backwards compatibility" and
   * forbid spaces — which is why phrase tags like "daily games" had to be collapsed
   * before. The parameter accepts 1-50 chars including spaces; no periods or ampersands.
   * One tag per post, so it rides on the first segment only.
   */
  async publishThread(accessToken: string, segments: string[], mediaUrl?: string, topicTag?: string): Promise<{ postId: string; permalink: string }> {
    const mediaKind = mediaUrl ? await this.assertMediaReachable(mediaUrl) : undefined;
    let replyToId = "";
    let firstPostId = "";
    for (const [index, segment] of segments.entries()) {
      // Media rides on the first segment only; later segments are replies in the chain.
      const attachMedia = Boolean(mediaUrl) && index === 0;
      const createBody = new URLSearchParams({ media_type: attachMedia ? (mediaKind === "image" ? "IMAGE" : "VIDEO") : "TEXT", text: segment, access_token: accessToken });
      if (attachMedia) createBody.set(mediaKind === "image" ? "image_url" : "video_url", mediaUrl as string);
      if (topicTag && index === 0) {
        const clean = topicTag.replace(/[.&]/g, "").trim().slice(0, 50);
        if (clean) createBody.set("topic_tag", clean);
      }
      if (replyToId) createBody.set("reply_to_id", replyToId);
      const createResponse = await this.fetcher(`${this.env.THREADS_API_BASE_URL}/me/threads`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: createBody });
      if (!createResponse.ok) throw providerError(createResponse.status, await createResponse.text(), "/me/threads");
      const createData = await json(createResponse);
      const containerId = String(createData.id ?? "");
      if (!containerId) throw new Error("Threads container creation did not return an id");
      if (attachMedia) await this.awaitContainerReady(accessToken, containerId);
      const postId = await this.publishContainer(accessToken, containerId);
      if (!firstPostId) firstPostId = postId;
      replyToId = postId;
    }
    const detailUrl = new URL(`${this.env.THREADS_API_BASE_URL}/${firstPostId}`);
    detailUrl.searchParams.set("fields", "id,permalink");
    detailUrl.searchParams.set("access_token", accessToken);
    const detailResponse = await this.fetcher(detailUrl, { method: "GET" });
    if (!detailResponse.ok) return { postId: firstPostId, permalink: "" };
    const details = await json(detailResponse);
    return { postId: firstPostId, permalink: String(details.permalink ?? "") };
  }

  /**
   * Turn a public post URL (someone else's thread, not ours) into the numeric id
   * replies need as reply_to_id, via Meta's oEmbed endpoint. Built as a plain string
   * rather than URL/URLSearchParams: those encode "|" to %7C, and the app token is
   * only valid in its literal pipe-delimited form.
   */
  async resolvePostId(postUrl: string): Promise<string | null> {
    const accessToken = this.appToken();
    const endpoint = `${this.env.THREADS_API_BASE_URL}/oembed?url=${encodeURIComponent(postUrl)}&access_token=${accessToken}`;
    const response = await this.fetcher(endpoint, { method: "GET" });
    if (!response.ok) return null;
    const data = await json(response);
    const postId = String(data.id ?? "");
    if (!postId) throw providerError(response.status, JSON.stringify(data), "/oembed");
    return postId;
  }

  /**
   * Reply to a stranger's post. Unlike publishThread, there is no chain of our own
   * segments to walk - one container, one publish, reusing publishContainer so the
   * container-not-settled retry stays in one place.
   */
  async publishReply(accessToken: string, replyToId: string, text: string): Promise<{ postId: string; permalink: string }> {
    const createBody = new URLSearchParams({ media_type: "TEXT", text, reply_to_id: replyToId, access_token: accessToken });
    const createResponse = await this.fetcher(`${this.env.THREADS_API_BASE_URL}/me/threads`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: createBody });
    if (!createResponse.ok) throw providerError(createResponse.status, await createResponse.text(), "/me/threads");
    const createData = await json(createResponse);
    const containerId = String(createData.id ?? "");
    if (!containerId) throw new Error("Threads container creation did not return an id");
    const postId = await this.publishContainer(accessToken, containerId);
    const detailUrl = new URL(`${this.env.THREADS_API_BASE_URL}/${postId}`);
    detailUrl.searchParams.set("fields", "id,permalink");
    detailUrl.searchParams.set("access_token", accessToken);
    const detailResponse = await this.fetcher(detailUrl, { method: "GET" });
    if (!detailResponse.ok) return { postId, permalink: "" };
    const details = await json(detailResponse);
    return { postId, permalink: String(details.permalink ?? "") };
  }
}
