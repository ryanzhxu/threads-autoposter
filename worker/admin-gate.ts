/**
 * Admin gate for the Flywheel dashboard.
 *
 * Until 2026-11-21 this app's only authentication was a STATS_KEY query
 * parameter on two read-only JSON feeds. The dashboard itself, and every form
 * POST behind it — including `/drafts/<id>/approve` — were served to anyone
 * who hit the workers.dev hostname. `*.workers.dev` names are guessable and
 * are scanned, so that was the whole control.
 *
 * Cloudflare Access cannot cover this: its policies apply to hostnames in a
 * zone you control, and `threads-autoposter.rxlab.workers.dev` was not one.
 * `workers_dev` has since been turned off (2026-11-23) once
 * `quirky/functions/stats.js` was moved off that hostname onto the
 * `ad.ryanxu.dev` custom domain, but the gate stays — a custom domain is
 * still a public hostname, not a secret.
 *
 * It fails CLOSED when ADMIN_KEY is unset, which is the pattern app.ts
 * already uses for STATS_KEY: "if the secret is unset, every request is
 * refused rather than silently open."
 */
import type { Env } from "./types.js";

export const ADMIN_COOKIE = "fw_admin";

/** 30 days. Long enough not to be a nuisance for a single-operator tool. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

/**
 * Paths that bypass the gate.
 *
 * `/api/schedule-feed` and `/api/geo-signals` are listed because they carry
 * their own STATS_KEY check and have an external consumer (quirky.gg/stats)
 * that cannot hold an admin session. `/r/<code>` is public by design — the
 * code is the only credential a reader ever has.
 */
const PUBLIC_EXACT = new Set(["/healthz", "/api/schedule-feed", "/api/geo-signals"]);
const PUBLIC_PREFIXES = ["/static/", "/r/"];

export function isPublicPath(path: string): boolean {
  // Compare on the normalised path only. A caller passing a full URL or a
  // query string would otherwise let `?next=/static/` read as public.
  const clean = path.split("?")[0].split("#")[0];
  if (clean.includes("..")) return false;
  if (PUBLIC_EXACT.has(clean)) return true;
  return PUBLIC_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export interface AdminCheck {
  ok: boolean;
  /** Set-Cookie value to attach, present only when a login just succeeded. */
  setCookie?: string;
  /** The response to return as-is when `ok` is false. */
  response?: Response;
}

/** Timing-safe string comparison, so a wrong key leaks nothing by duration. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function cookieToken(key: string): Promise<string> {
  // The cookie holds a hash rather than the key itself: it is sent on every
  // request and persisted to disk by the browser, and the raw key also works
  // as a query parameter.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("fw:" + key));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === name) return rest.join("=");
  }
  return null;
}

export async function checkAdmin(request: Request, env: Env): Promise<AdminCheck> {
  const key = env.ADMIN_KEY;
  if (!key) {
    return {
      ok: false,
      response: new Response(
        "This deployment is locked: ADMIN_KEY is not set.\n\n" +
          "Set it with:  npx wrangler secret put ADMIN_KEY\n",
        { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
      ),
    };
  }

  const expected = await cookieToken(key);

  const held = readCookie(request, ADMIN_COOKIE);
  if (held && sameSecret(held, expected)) return { ok: true };

  const offered = new URL(request.url).searchParams.get("admin_key");
  if (offered && sameSecret(offered, key)) {
    return {
      ok: true,
      setCookie:
        `${ADMIN_COOKIE}=${expected}; Path=/; HttpOnly; Secure; SameSite=Strict; ` +
        `Max-Age=${COOKIE_MAX_AGE}`,
    };
  }

  return {
    ok: false,
    response: new Response("Unauthorized.\n", {
      status: 401,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    }),
  };
}
