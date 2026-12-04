import "server-only";
import { turnstileKeys, TURNSTILE_VERIFY_URL } from "@/lib/clearline/self-signup/config";
import { TURNSTILE_POLICY } from "@/lib/net/outbound-hosts";
import { safeFetch, type SafeFetchDeps } from "@/lib/net/safe-fetch";

/**
 * v1/self-serve part A: Cloudflare Turnstile on the sign-up form, ONLY when CLEARLINE_TURNSTILE_SITE_KEY and
 * CLEARLINE_TURNSTILE_SECRET_KEY are both set. The browser's token is checked against Cloudflare's siteverify on the
 * server, once (Cloudflare refuses a token used twice), for this site's hostname and the "sign-up" action. Any failure
 * (no token, Cloudflare says no, a timeout, an error) refuses: it fails closed. Off: always true, nothing is called.
 * Tests answer siteverify with a fake (no network); the real endpoint is never called from a test.
 */
export const TURNSTILE_ACTION = "sign-up";

let deps: SafeFetchDeps = {};
/** Tests only: a fixed DNS answer (the request itself still goes through the SSRF-safe client, to a faked fetch). */
export function setTurnstileDepsForTests(d: SafeFetchDeps) { deps = d; }

export async function turnstilePasses(token: unknown, ip: string | null): Promise<boolean> {
  const keys = turnstileKeys();
  if (!keys) return true;
  if (typeof token !== "string" || token.length < 1 || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: keys.secretKey, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const res = await safeFetch(TURNSTILE_VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) }, TURNSTILE_POLICY, deps);
    if (!res.ok) return false;
    const r = (await res.json()) as { success?: unknown; hostname?: unknown; action?: unknown };
    const host = (() => { try { return new URL(process.env.CLEARLINE_ORIGIN ?? "").hostname; } catch { return ""; } })();
    return r.success === true && r.hostname === host && r.action === TURNSTILE_ACTION;
  } catch (e) {
    console.error(JSON.stringify({ event: "turnstile_unavailable", error: e instanceof Error ? e.name : "unknown" }));
    return false;
  }
}
