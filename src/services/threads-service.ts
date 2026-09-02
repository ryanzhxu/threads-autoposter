import { env } from "../config/env.js";
import { log } from "../lib/log.js";

export interface ThreadsServiceConfig {
  THREADS_APP_ID?: string;
  THREADS_APP_SECRET?: string;
  THREADS_REDIRECT_URI?: string;
  THREADS_SCOPES: string;
  THREADS_API_BASE_URL: string;
  THREADS_AUTH_BASE_URL: string;
  hasThreadsAppConfig: boolean;
}

export type FetchPort = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface TokenResponse {
  access_token: string;
  user_id?: string;
  token_type?: string;
}

interface ThreadsProfile {
  id: string;
  username?: string;
  name?: string;
  threads_profile_picture_url?: string;
}

interface ThreadsApiErrorBody {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

async function readResponseBody(response: Response): Promise<string> {
  return await response.text();
}

function formatThreadsError(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as ThreadsApiErrorBody;
    const error = parsed.error;
    if (error) {
      const parts = [
        error.message ? `message=${error.message}` : "",
        error.type ? `type=${error.type}` : "",
        typeof error.code === "number" ? `code=${error.code}` : "",
        typeof error.error_subcode === "number" ? `subcode=${error.error_subcode}` : "",
        error.fbtrace_id ? `fbtrace_id=${error.fbtrace_id}` : ""
      ].filter(Boolean);
      return `status=${status} ${parts.join(" ")}`.trim();
    }
  } catch {
    // fall through to raw body
  }

  return `status=${status} body=${rawBody}`;
}

export class ThreadsService {
  constructor(
    private readonly config: ThreadsServiceConfig = env,
    private readonly fetcher: FetchPort = fetch.bind(globalThis)
  ) {}

  buildAuthUrl(state: string): string {
    if (!this.config.hasThreadsAppConfig) {
      throw new Error("Threads app configuration is incomplete");
    }

    const url = new URL(this.config.THREADS_AUTH_BASE_URL);
    url.searchParams.set("client_id", this.config.THREADS_APP_ID as string);
    url.searchParams.set("redirect_uri", this.config.THREADS_REDIRECT_URI as string);
    url.searchParams.set("scope", this.config.THREADS_SCOPES);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async exchangeCode(code: string): Promise<TokenResponse> {
    if (!this.config.hasThreadsAppConfig) {
      throw new Error("Threads app configuration is incomplete");
    }

    const body = new URLSearchParams({
      client_id: this.config.THREADS_APP_ID as string,
      client_secret: this.config.THREADS_APP_SECRET as string,
      grant_type: "authorization_code",
      redirect_uri: this.config.THREADS_REDIRECT_URI as string,
      code
    });

    const response = await this.fetcher(`${this.config.THREADS_API_BASE_URL}/oauth/access_token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded"
      },
      body
    });

    if (!response.ok) {
      const message = await readResponseBody(response);
      const formatted = formatThreadsError(response.status, message);
      log("error", "Threads token exchange failed", { formatted });
      throw new Error(`Threads token exchange failed: ${formatted}`);
    }

    return (await response.json()) as TokenResponse;
  }

  async getProfile(accessToken: string): Promise<ThreadsProfile> {
    const url = new URL(`${this.config.THREADS_API_BASE_URL}/me`);
    url.searchParams.set("fields", "id,username,name,threads_profile_picture_url");
    url.searchParams.set("access_token", accessToken);

    const response = await this.fetcher(url, { method: "GET" });
    if (!response.ok) {
      const message = await readResponseBody(response);
      const formatted = formatThreadsError(response.status, message);
      log("error", "Threads profile fetch failed", { formatted });
      throw new Error(`Threads profile fetch failed: ${formatted}`);
    }

    return (await response.json()) as ThreadsProfile;
  }

  async publishThread(accessToken: string, segments: string[]): Promise<{ postId: string; permalink: string }> {
    let replyToId: string | null = null;
    let firstPostId = "";

    log("info", "Threads publish started", {
      segmentCount: segments.length,
      hasReplyChain: false
    });

    for (const [index, segment] of segments.entries()) {
      const createUrl = new URL(`${this.config.THREADS_API_BASE_URL}/me/threads`);
      const createBody = new URLSearchParams({
        media_type: "TEXT",
        text: segment,
        access_token: accessToken
      });

      if (replyToId) {
        createBody.set("reply_to_id", replyToId);
      }

      log("debug", "Creating Threads container", {
        segmentIndex: index,
        segmentLength: segment.length,
        hasReplyToId: Boolean(replyToId)
      });

      const createResponse = await this.fetcher(createUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded"
        },
        body: createBody
      });

      if (!createResponse.ok) {
        const message = await readResponseBody(createResponse);
        const formatted = formatThreadsError(createResponse.status, message);
        log("error", "Threads container creation failed", {
          segmentIndex: index,
          formatted
        });
        throw new Error(`Threads container creation failed: ${formatted}`);
      }

      const createData = (await createResponse.json()) as { id?: string };
      if (!createData.id) {
        throw new Error("Threads container creation did not return an id");
      }

      log("debug", "Threads container created", {
        segmentIndex: index,
        containerId: createData.id
      });

      const publishBody = new URLSearchParams({
        creation_id: createData.id,
        access_token: accessToken
      });

      log("debug", "Publishing Threads container", {
        segmentIndex: index,
        containerId: createData.id
      });

      const publishResponse = await this.fetcher(`${this.config.THREADS_API_BASE_URL}/me/threads_publish`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded"
        },
        body: publishBody
      });

      if (!publishResponse.ok) {
        const message = await readResponseBody(publishResponse);
        const formatted = formatThreadsError(publishResponse.status, message);
        log("error", "Threads publish failed", {
          segmentIndex: index,
          formatted
        });
        throw new Error(`Threads publish failed: ${formatted}`);
      }

      const publishData = (await publishResponse.json()) as { id?: string };
      if (!publishData.id) {
        throw new Error("Threads publish did not return a post id");
      }

      log("info", "Threads container published", {
        segmentIndex: index,
        postId: publishData.id
      });

      if (!firstPostId) {
        firstPostId = publishData.id;
      }
      replyToId = publishData.id;
    }

    const detailsUrl = new URL(`${this.config.THREADS_API_BASE_URL}/${firstPostId}`);
    detailsUrl.searchParams.set("fields", "id,permalink");
    detailsUrl.searchParams.set("access_token", accessToken);

    const detailResponse = await this.fetcher(detailsUrl, { method: "GET" });
    if (!detailResponse.ok) {
      const detailMessage = await readResponseBody(detailResponse);
      log("warn", "Threads permalink lookup failed", {
        status: detailResponse.status,
        detailMessage: formatThreadsError(detailResponse.status, detailMessage)
      });
      return { postId: firstPostId, permalink: "" };
    }

    const detailData = (await detailResponse.json()) as { permalink?: string };
    log("info", "Threads publish completed", {
      postId: firstPostId,
      permalinkFound: Boolean(detailData.permalink)
    });
    return { postId: firstPostId, permalink: detailData.permalink ?? "" };
  }
}
