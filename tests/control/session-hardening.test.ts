/**
 * Platform plan E3: proof for what the session layer already promises.
 *  - every control route that changes something refuses a foreign Origin (403) before anything else, and without a
 *    session answers 401 (the Idempotency-Key and the body are only read after that);
 *  - on an https origin the session and organisation cookies are Secure (__Secure- prefix), HttpOnly, SameSite=Strict;
 *  - no single sign-on provider is configured (the SsoProvider interface exists for later).
 * Sign-in limits per account and per address are proved in auth.test.ts and login-security.test.ts.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOwner, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { ssoProvidersFor } from "../../src/server/sso";

const ROOT = "src/app/api/control";
const routes = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? routes(p) : n === "route.ts" ? [p] : []; });
/** Guarded another way (see tests/security/route-guards.test.ts): a signed webhook, the public pack verifier. */
const NOT_ORIGIN_BOUND = new Set(["provider-webhooks/[connectionId]", "verify"]);
/** Demo build only: 404 in every other build, before any check. */
const DEMO_ONLY = new Set(["demo/feedback", "demo/reset", "demo/switch"]);
/** No session by design (the one-time token is the proof); Origin is still checked. */
const NO_SESSION = new Set(["invitations/accept", "org"]);
const ORIGIN = process.env.CLEARLINE_ORIGIN!;

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
async function writeHandlers(): Promise<{ route: string; method: string; fn: Handler }[]> {
  const out: { route: string; method: string; fn: Handler }[] = [];
  for (const file of routes(ROOT)) {
    const route = path.relative(ROOT, path.dirname(file)) || ".";
    const mod = (await import(path.resolve(file))) as Record<string, unknown>;
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) if (typeof mod[method] === "function") out.push({ route, method, fn: mod[method] as Handler });
  }
  return out;
}
/** A real action for the routes that answer 404 to an unknown one before anything else (nothing is read or changed). */
const ACTION: Record<string, string> = { "merchant/posting-rules/[action]": "sign", "security/[action]": "revoke-session" };
const params = (route: string) => ({ params: Promise.resolve({ action: ACTION[route] ?? "x", id: "00000000-0000-4000-8000-000000000000", orderId: "x", connectionId: "00000000-0000-4000-8000-000000000000", slug: "x", key: "x" }) });
const call = (h: { route: string; method: string; fn: Handler }, origin: string) =>
  h.fn(new Request(`${ORIGIN}/api/control/${h.route}`, { method: h.method, headers: { origin, "content-type": "application/json", "idempotency-key": "e3-hardening-0001" }, body: "{}" }), params(h.route));

const savedTrade = process.env.CLEARLINE_TRADE_FINANCE;
beforeAll(async () => { process.env.CLEARLINE_TRADE_FINANCE = "1"; await resetAndSeed(); }); // trade routes are 404 when the flag is off
afterAll(async () => { if (savedTrade === undefined) delete process.env.CLEARLINE_TRADE_FINANCE; else process.env.CLEARLINE_TRADE_FINANCE = savedTrade; await closeDatabase(); await closeOwner(); });

describe("E3: every write is bound to Clearline's own origin and a session", () => {
  it("a foreign Origin is refused with 403 CSRF_ORIGIN on every write route, signed in or not", async () => {
    const hs = (await writeHandlers()).filter((h) => !NOT_ORIGIN_BOUND.has(h.route) && !DEMO_ONLY.has(h.route));
    expect(hs.length).toBeGreaterThan(50);
    const wrong: string[] = [];
    for (const h of hs) {
      const r = await call(h, "https://attacker.example.invalid");
      const body = (await r.json().catch(() => ({}))) as { error?: { code?: string } };
      if (r.status !== 403 || body.error?.code !== "CSRF_ORIGIN") wrong.push(`${h.method} ${h.route} → ${r.status} ${body.error?.code ?? ""}`);
    }
    expect(wrong).toEqual([]);
  });

  it("from the right Origin without a session, every write that needs one answers 401", async () => {
    const hs = (await writeHandlers()).filter((h) => !NOT_ORIGIN_BOUND.has(h.route) && !DEMO_ONLY.has(h.route) && !NO_SESSION.has(h.route));
    const wrong: string[] = [];
    for (const h of hs) { const r = await call(h, ORIGIN); if (r.status !== 401) wrong.push(`${h.method} ${h.route} → ${r.status}`); }
    expect(wrong).toEqual([]);
  });

  it("demo-only routes answer 404 outside the demo build", async () => {
    for (const h of (await writeHandlers()).filter((x) => DEMO_ONLY.has(x.route))) expect((await call(h, ORIGIN)).status).toBe(404);
  });
});

describe("E3: cookies on an https origin", () => {
  it("the session cookie is __Secure-, Secure, HttpOnly, SameSite=Strict, Path=/; the organisation cookie is Secure too", async () => {
    const saved = process.env.CLEARLINE_ORIGIN;
    const https = "https://clearline.example.invalid";
    process.env.CLEARLINE_ORIGIN = https;
    globalThis.__clearlineAuth = undefined; // a fresh Better Auth built for the https origin
    try {
      const { POST } = await import("../../src/app/api/auth/[...all]/route");
      const res = await POST(new Request(`${https}/api/auth/sign-in/email`, { method: "POST",
        headers: { "content-type": "application/json", origin: https, "x-forwarded-for": "198.51.100.77" }, body: JSON.stringify({ email: "viewer@lumen.example", password: PASSWORD }) }));
      expect(res.status).toBe(200);
      const raw = res.headers.getSetCookie().find((c) => c.startsWith("__Secure-clearline.session_token="));
      expect(raw, res.headers.getSetCookie().join(" | ")).toBeDefined();
      for (const a of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*SameSite=Strict/i, /;\s*Path=\//i]) expect(raw).toMatch(a);
      const { DELETE } = await import("../../src/app/api/control/org/route");
      const out = await DELETE(new Request(`${https}/api/control/org`, { method: "DELETE", headers: { origin: https, "idempotency-key": "e3-org-cookie-0001" } }));
      expect(out.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict; Max-Age=0; Secure/);
    } finally {
      process.env.CLEARLINE_ORIGIN = saved;
      globalThis.__clearlineAuth = undefined;
    }
  });
});

describe("E3: single sign-on", () => {
  it("no SSO provider is configured; the interface exists for later", () => {
    expect(ssoProvidersFor("00000000-0000-4000-8000-000000000000")).toEqual([]);
  });
});
