import { describe, expect, it } from "vitest";
import { ADMIN_COOKIE, checkAdmin, isPublicPath } from "../worker/admin-gate.js";

/**
 * Why this exists.
 *
 * Until 2026-11-21 the only authentication in this app was a STATS_KEY query
 * parameter on two read-only JSON feeds. Everything else — the whole
 * dashboard and every form POST, including `/drafts/<id>/approve` — was
 * served to anyone who knew the workers.dev hostname, which is guessable and
 * is scanned. A visitor got the rendered Approve buttons and the draft IDs in
 * the form actions, against a deployment holding Threads OAuth with
 * threads_content_publish scope.
 *
 * The gate must fail CLOSED when ADMIN_KEY is unset, matching the pattern
 * already used for STATS_KEY in app.ts: "if the secret is unset, every
 * request is refused rather than silently open."
 */

const KEY = "s3cret-admin-key";
const env = { ADMIN_KEY: KEY } as never;

function get(path: string, init?: RequestInit) {
  return new Request("https://example.workers.dev" + path, init);
}

describe("isPublicPath", () => {
  it("leaves the health check open", () => {
    expect(isPublicPath("/healthz")).toBe(true);
  });

  it("leaves static assets open", () => {
    expect(isPublicPath("/static/app.css")).toBe(true);
  });

  it("leaves short links open, because the code is the only credential", () => {
    expect(isPublicPath("/r/mkt_ab12cd")).toBe(true);
  });

  it("leaves the two key-gated feeds open to the gate, since they gate themselves", () => {
    expect(isPublicPath("/api/schedule-feed")).toBe(true);
    expect(isPublicPath("/api/geo-signals")).toBe(true);
  });

  it("protects the dashboard", () => {
    expect(isPublicPath("/")).toBe(false);
  });

  it("protects draft approval", () => {
    expect(isPublicPath("/drafts/draft_rxlab_04/approve")).toBe(false);
  });

  it("protects settings", () => {
    expect(isPublicPath("/settings")).toBe(false);
  });

  it("does not let a crafted prefix walk out of the protected area", () => {
    // `/static/` is a prefix match; these must not be mistaken for it.
    expect(isPublicPath("/staticky")).toBe(false);
    expect(isPublicPath("/drafts/x/approve?next=/static/")).toBe(false);
    expect(isPublicPath("/healthz/../settings")).toBe(false);
  });
});

describe("checkAdmin", () => {
  it("refuses a request with no credential", async () => {
    const result = await checkAdmin(get("/"), env);
    expect(result.ok).toBe(false);
    expect(result.response?.status).toBe(401);
  });

  it("accepts the right key in the query string", async () => {
    const result = await checkAdmin(get("/?admin_key=" + KEY), env);
    expect(result.ok).toBe(true);
  });

  it("refuses the wrong key in the query string", async () => {
    const result = await checkAdmin(get("/?admin_key=wrong"), env);
    expect(result.ok).toBe(false);
  });

  it("sets a cookie after a successful query-string login, so the key leaves the URL", async () => {
    const result = await checkAdmin(get("/?admin_key=" + KEY), env);
    expect(result.setCookie).toContain(ADMIN_COOKIE + "=");
    expect(result.setCookie).toContain("HttpOnly");
    expect(result.setCookie).toContain("Secure");
    expect(result.setCookie).toMatch(/SameSite=(Strict|Lax)/);
  });

  it("accepts a valid cookie on later requests", async () => {
    const login = await checkAdmin(get("/?admin_key=" + KEY), env);
    const cookieValue = /([^=]+)=([^;]+)/.exec(login.setCookie!)!;
    const result = await checkAdmin(
      get("/", { headers: { Cookie: `${cookieValue[1]}=${cookieValue[2]}` } }),
      env,
    );
    expect(result.ok).toBe(true);
    // Nothing new to set: the browser already holds it.
    expect(result.setCookie).toBeUndefined();
  });

  it("refuses a forged cookie", async () => {
    const result = await checkAdmin(
      get("/", { headers: { Cookie: `${ADMIN_COOKIE}=not-the-key` } }),
      env,
    );
    expect(result.ok).toBe(false);
  });

  it("does not put the raw key in the cookie", async () => {
    // The cookie is sent on every request and persisted by the browser; a
    // hashed value means reading the cookie jar does not hand over the secret
    // that also works as a query parameter.
    const result = await checkAdmin(get("/?admin_key=" + KEY), env);
    expect(result.setCookie).not.toContain(KEY);
  });

  it("ignores unrelated cookies around it", async () => {
    const login = await checkAdmin(get("/?admin_key=" + KEY), env);
    const token = /=([^;]+)/.exec(login.setCookie!)![1];
    const result = await checkAdmin(
      get("/", { headers: { Cookie: `theme=dark; ${ADMIN_COOKIE}=${token}; tz=PST` } }),
      env,
    );
    expect(result.ok).toBe(true);
  });

  it("fails closed when ADMIN_KEY is unset, rather than letting everyone in", async () => {
    const result = await checkAdmin(get("/?admin_key=anything"), {} as never);
    expect(result.ok).toBe(false);
    expect(result.response?.status).toBe(503);
    await expect(result.response!.text()).resolves.toMatch(/ADMIN_KEY/);
  });

  it("fails closed when ADMIN_KEY is an empty string", async () => {
    const result = await checkAdmin(get("/?admin_key="), { ADMIN_KEY: "" } as never);
    expect(result.ok).toBe(false);
    expect(result.response?.status).toBe(503);
  });
});
