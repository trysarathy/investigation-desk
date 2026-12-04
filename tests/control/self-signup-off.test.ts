/**
 * v1/self-serve part A, switched OFF (CLEARLINE_SELF_SIGNUP unset, as in every deployment today): Better Auth is built
 * without the sign-up plugin, both endpoints answer 404 at the route AND inside Better Auth, a Google sign-in for an
 * unknown address creates nothing (even with a forged-looking ticket cookie), and sign-in is exactly as before.
 * Google is never called (a fake token endpoint). Fictional people and test-only values only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { readOutbox } from "../support/email-outbox";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
delete process.env.CLEARLINE_SELF_SIGNUP;
const ON = { CLEARLINE_EMAIL_SENDER: "outbox", CLEARLINE_GOOGLE_CLIENT_ID: "fictional-client-id.apps.example", CLEARLINE_GOOGLE_CLIENT_SECRET: "fictional-test-only-client-secret" };
Object.assign(process.env, ON);
const ORIGIN = process.env.CLEARLINE_ORIGIN!;

let googleUser: { sub: string; email: string; email_verified: boolean; name?: string } | null = null;
const realFetch = globalThis.fetch;
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://oauth2.googleapis.com/token") {
    if (!googleUser) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } });
    const now = Math.floor(Date.now() / 1000);
    const idToken = `${b64u({ alg: "RS256", kid: "fictional" })}.${b64u({ iss: "https://accounts.google.com", aud: ON.CLEARLINE_GOOGLE_CLIENT_ID, iat: now, exp: now + 600, ...googleUser })}.c2ln`;
    return new Response(JSON.stringify({ access_token: "fictional", expires_in: 3599, token_type: "Bearer", id_token: idToken }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (/^https?:\/\//.test(url) && !url.startsWith(ORIGIN)) throw new Error(`test refused an outbound request to ${new URL(url).host}`);
  return realFetch(input as RequestInfo, init);
});

const { POST: authPOST, GET: authGET } = await import("../../src/app/api/auth/[...all]/route");
const { auth: betterAuth } = await import("../../src/server/auth");
const { setCodeSendTimingForTests } = await import("../../src/server/auth-route");
const { closeDatabase } = await import("../../src/server/db/client");
const { closeProvisioningDatabase } = await import("../../src/server/db/provisioning");
const { selfSignupEnabled, signUpMethods } = await import("../../src/lib/clearline/self-signup/config");

let n = 0;
const ip = () => `203.0.113.${(n++ % 250) + 1}`;
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c));
const post = (path: string, body: unknown, cookie?: string) => authPOST(new Request(`${ORIGIN}/api/auth${path}`, {
  method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
}));
const form = { method: "code", email: "off.person@coatsrus.example", name: "Off Person (fictional)", company: "Off Co (fictional)", country: "SG", timezone: "Asia/Singapore", currency: "SGD", terms: true };

beforeAll(async () => { await resetAndSeed(); setCodeSendTimingForTests({ floorMs: 0, awaitAll: true }); });
afterAll(async () => { vi.unstubAllGlobals(); await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("self sign-up switched off (CLEARLINE_SELF_SIGNUP unset)", () => {
  it("is off even with every method configured", () => {
    expect(selfSignupEnabled()).toBe(false);
    expect(signUpMethods()).toEqual({ google: false, emailCode: false, password: false });
  });

  it("both endpoints are 404 at the route and inside Better Auth (the plugin is not built)", async () => {
    for (const p of ["/clearline/create-account/start", "/clearline/create-account/verify"]) {
      expect((await post(p, form)).status, p).toBe(404);
      const direct = await betterAuth().handler(new Request(`${ORIGIN}/api/auth${p}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(form) }));
      expect(direct.status, `${p} inside Better Auth`).toBe(404);
    }
    expect(Object.keys(betterAuth().api).some((k) => /signUpStart|signUpVerify/.test(k))).toBe(false);
    expect(await readOutbox(process.env.CLEARLINE_TEST_OWNER_URL!, form.email)).toEqual([]);
  });

  it("Google for an unknown address is refused (a 'signup' cookie changes nothing) and the error goes to the sign-in page", async () => {
    const start = await post("/sign-in/social", { provider: "google" }, "clearline.signup=forged.c2ln");
    expect(start.status).toBe(200);
    const state = new URL(((await start.clone().json()) as { url: string }).url).searchParams.get("state")!;
    googleUser = { sub: "g-off-unknown", email: "unknown.off@coatsrus.example", email_verified: true, name: "Unknown" };
    const cb = await authGET(new Request(`${ORIGIN}/api/auth/callback/google?code=fictional&state=${encodeURIComponent(state)}`, { headers: { cookie: [...cookiesOf(start), "clearline.signup=forged.c2ln"].join("; ") } }));
    googleUser = null;
    expect(cb.headers.get("location") ?? "").toContain("/control/sign-in?error=");
    expect((await ownerDb().execute(sql`select id from users where email = 'unknown.off@coatsrus.example'`)).rows).toEqual([]);
  });

  it("sign-in is unchanged: password sign-in works, an unknown address gets no code", async () => {
    expect((await post("/sign-in/email", { email: "viewer@lumen.example", password: PASSWORD })).status).toBe(200);
    expect((await post("/email-otp/send-verification-otp", { email: "unknown.off@coatsrus.example", type: "sign-in" })).status).toBe(200);
    expect(await readOutbox(process.env.CLEARLINE_TEST_OWNER_URL!, "unknown.off@coatsrus.example")).toEqual([]);
  });
});
