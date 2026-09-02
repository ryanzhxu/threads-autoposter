import { describe, expect, it, vi } from "vitest";
import { ThreadsService, type FetchPort, type ThreadsServiceConfig } from "../src/services/threads-service.js";

const config: ThreadsServiceConfig = {
  THREADS_APP_ID: "app-123",
  THREADS_APP_SECRET: "secret-456",
  THREADS_REDIRECT_URI: "https://autoposter.test/auth/threads/callback",
  THREADS_SCOPES: "threads_basic,threads_content_publish",
  THREADS_API_BASE_URL: "https://graph.threads.test",
  THREADS_AUTH_BASE_URL: "https://threads.test/oauth/authorize",
  hasThreadsAppConfig: true
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

describe("Threads OAuth client", () => {
  it("builds an authorization URL with the configured callback, scopes, and state", () => {
    const service = new ThreadsService(config, vi.fn() as FetchPort);

    const url = new URL(service.buildAuthUrl("state-123"));

    expect(url.origin + url.pathname).toBe("https://threads.test/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "app-123",
      redirect_uri: "https://autoposter.test/auth/threads/callback",
      scope: "threads_basic,threads_content_publish",
      response_type: "code",
      state: "state-123"
    });
  });

  it("exchanges the callback code and loads the connected profile", async () => {
    const fetcher = vi
      .fn<FetchPort>()
      .mockResolvedValueOnce(jsonResponse({ access_token: "token-123", user_id: "user-1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "user-1", username: "tester" }));
    const service = new ThreadsService(config, fetcher);

    const token = await service.exchangeCode("code-123");
    const profile = await service.getProfile(token.access_token);

    const [exchangeUrl, exchangeInit] = fetcher.mock.calls[0];
    expect(exchangeUrl).toBe("https://graph.threads.test/oauth/access_token");
    expect(exchangeInit?.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(String(exchangeInit?.body)))).toMatchObject({
      client_id: "app-123",
      client_secret: "secret-456",
      redirect_uri: "https://autoposter.test/auth/threads/callback",
      code: "code-123"
    });
    expect(String(fetcher.mock.calls[1][0])).toContain("/me?");
    expect(profile).toEqual({ id: "user-1", username: "tester" });
  });

  it("creates and publishes a reply chain before loading the first post permalink", async () => {
    const fetcher = vi
      .fn<FetchPort>()
      .mockResolvedValueOnce(jsonResponse({ id: "container-1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "post-1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "container-2" }))
      .mockResolvedValueOnce(jsonResponse({ id: "post-2" }))
      .mockResolvedValueOnce(jsonResponse({ permalink: "https://threads.test/post-1" }));
    const service = new ThreadsService(config, fetcher);

    await expect(service.publishThread("token-123", ["First", "Second"])).resolves.toEqual({
      postId: "post-1",
      permalink: "https://threads.test/post-1"
    });

    const firstCreate = new URLSearchParams(String(fetcher.mock.calls[0][1]?.body));
    const secondCreate = new URLSearchParams(String(fetcher.mock.calls[2][1]?.body));
    expect(Object.fromEntries(firstCreate)).toEqual({
      media_type: "TEXT",
      text: "First",
      access_token: "token-123"
    });
    expect(Object.fromEntries(secondCreate)).toEqual({
      media_type: "TEXT",
      text: "Second",
      access_token: "token-123",
      reply_to_id: "post-1"
    });
    expect(String(fetcher.mock.calls[4][0])).toContain("/post-1?");
  });

  it("keeps the published post id when permalink lookup fails", async () => {
    const fetcher = vi
      .fn<FetchPort>()
      .mockResolvedValueOnce(jsonResponse({ id: "container-1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "post-1" }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: "Unavailable" } }, 503));
    const service = new ThreadsService(config, fetcher);

    await expect(service.publishThread("token-123", ["First"])).resolves.toEqual({
      postId: "post-1",
      permalink: ""
    });
  });

  it("stops before publish when container creation is rejected", async () => {
    const fetcher = vi.fn<FetchPort>().mockResolvedValue(
      jsonResponse({ error: { message: "Invalid content", type: "ThreadsApiException", code: 100 } }, 400)
    );
    const service = new ThreadsService(config, fetcher);

    await expect(service.publishThread("token-123", ["Invalid"])).rejects.toThrow(
      "Threads container creation failed: status=400 message=Invalid content type=ThreadsApiException code=100"
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("includes structured provider details in OAuth exchange failures", async () => {
    const fetcher = vi.fn<FetchPort>().mockResolvedValue(
      jsonResponse(
        { error: { message: "Invalid code", type: "OAuthException", code: 190, error_subcode: 123 } },
        400
      )
    );
    const service = new ThreadsService(config, fetcher);

    await expect(service.exchangeCode("bad-code")).rejects.toThrow(
      "Threads token exchange failed: status=400 message=Invalid code type=OAuthException code=190 subcode=123"
    );
  });
});
