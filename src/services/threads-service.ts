import { env } from "../config/env.js";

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

export class ThreadsService {
  buildAuthUrl(state: string): string {
    if (!env.hasThreadsAppConfig) {
      throw new Error("Threads app configuration is incomplete");
    }

    const url = new URL(env.THREADS_AUTH_BASE_URL);
    url.searchParams.set("client_id", env.THREADS_APP_ID as string);
    url.searchParams.set("redirect_uri", env.THREADS_REDIRECT_URI as string);
    url.searchParams.set("scope", env.THREADS_SCOPES);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async exchangeCode(code: string): Promise<TokenResponse> {
    if (!env.hasThreadsAppConfig) {
      throw new Error("Threads app configuration is incomplete");
    }

    const body = new URLSearchParams({
      client_id: env.THREADS_APP_ID as string,
      client_secret: env.THREADS_APP_SECRET as string,
      grant_type: "authorization_code",
      redirect_uri: env.THREADS_REDIRECT_URI as string,
      code
    });

    const response = await fetch(`${env.THREADS_API_BASE_URL}/oauth/access_token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded"
      },
      body
    });

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Threads token exchange failed: ${response.status} ${message}`);
    }

    return (await response.json()) as TokenResponse;
  }

  async getProfile(accessToken: string): Promise<ThreadsProfile> {
    const url = new URL(`${env.THREADS_API_BASE_URL}/me`);
    url.searchParams.set("fields", "id,username,name,threads_profile_picture_url");
    url.searchParams.set("access_token", accessToken);

    const response = await fetch(url, { method: "GET" });
    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Threads profile fetch failed: ${response.status} ${message}`);
    }

    return (await response.json()) as ThreadsProfile;
  }

  async publishThread(accessToken: string, segments: string[]): Promise<{ postId: string; permalink: string }> {
    let replyToId: string | null = null;
    let firstPostId = "";

    for (const segment of segments) {
      const createUrl = new URL(`${env.THREADS_API_BASE_URL}/me/threads`);
      const createBody = new URLSearchParams({
        media_type: "TEXT",
        text: segment,
        access_token: accessToken
      });

      if (replyToId) {
        createBody.set("reply_to_id", replyToId);
      }

      const createResponse = await fetch(createUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded"
        },
        body: createBody
      });

      if (!createResponse.ok) {
        const message = await createResponse.text();
        throw new Error(`Threads container creation failed: ${createResponse.status} ${message}`);
      }

      const createData = (await createResponse.json()) as { id?: string };
      if (!createData.id) {
        throw new Error("Threads container creation did not return an id");
      }

      const publishBody = new URLSearchParams({
        creation_id: createData.id,
        access_token: accessToken
      });

      const publishResponse = await fetch(`${env.THREADS_API_BASE_URL}/me/threads_publish`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded"
        },
        body: publishBody
      });

      if (!publishResponse.ok) {
        const message = await publishResponse.text();
        throw new Error(`Threads publish failed: ${publishResponse.status} ${message}`);
      }

      const publishData = (await publishResponse.json()) as { id?: string };
      if (!publishData.id) {
        throw new Error("Threads publish did not return a post id");
      }

      if (!firstPostId) {
        firstPostId = publishData.id;
      }
      replyToId = publishData.id;
    }

    const detailsUrl = new URL(`${env.THREADS_API_BASE_URL}/${firstPostId}`);
    detailsUrl.searchParams.set("fields", "id,permalink");
    detailsUrl.searchParams.set("access_token", accessToken);

    const detailResponse = await fetch(detailsUrl, { method: "GET" });
    if (!detailResponse.ok) {
      return { postId: firstPostId, permalink: "" };
    }

    const detailData = (await detailResponse.json()) as { permalink?: string };
    return { postId: firstPostId, permalink: detailData.permalink ?? "" };
  }
}
