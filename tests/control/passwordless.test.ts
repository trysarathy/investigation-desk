/**
 * v1/email-access Part A: passwordless sign-in ("Email me a sign-in code", "Sign in with Google") against PostgreSQL 16
 * and the REAL route handlers, Better Auth configuration and database hooks. Invite-only (no self sign-up), neutral
 * answers (no account enumeration), codes that expire, work once and die after 3 wrong guesses, database rate limits,
 * MFA still mandatory for Admins and Approvers, and nothing reachable while the methods are off.
 *
 * Google is never called: the token exchange is answered by a fake fetch that returns a fictional, unsigned ID token
 * (Better Auth reads the redirect flow's ID token from the TLS response of Google's token endpoint). The local outbox
 * stands in for Resend. All people, addresses, client ids and secrets are fictional, test-only values.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed, totp } from "./harness";
import { readOutbox } from "../support/email-outbox";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
// The methods are on for this file (Better Auth is built once per file, on first use, from these settings).
const ON = { CLEARLINE_EMAIL_SENDER: "outbox", CLEARLINE_GOOGLE_CLIENT_ID: "fictional-client-id.apps.example", CLEARLINE_GOOGLE_CLIENT_SECRET: "fictional-test-only-client-secret" };
Object.assign(process.env, ON);
const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const OWNER_URL = process.env.CLEARLINE_TEST_OWNER_URL!;

// ---- the fake Google token endpoint (no network) -------------------------------------------------------------------
type GoogleUser = { sub: string; email: string; email_verified: boolean; name?: string };
let googleUser: GoogleUser | null = null;
const realFetch = globalThis.fetch;
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unsignedIdToken = (u: GoogleUser) => `${b64u({ alg: "RS256", kid: "fictional", typ: "JWT" })}.${b64u({ iss: "https://accounts.google.com", aud: ON.CLEARLINE_GOOGLE_CLIENT_ID, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...u })}.c2ln`;
const outbound: string[] = [];
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  outbound.push(url);
  if (url === "https://oauth2.googleapis.com/token") {
    if (!googleUser) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ access_token: "fictional-access-token", expires_in: 3599, scope: "openid email profile", token_type: "Bearer", id_token: unsignedIdToken(googleUser) }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (/^https?:\/\//.test(url) && !url.startsWith(ORIGIN)) throw new Error(`test refused an outbound request to ${new URL(url).host}`);
  return realFetch(input as RequestInfo, init);
});

const { POST: authPOST, GET: authGET } = await import("../../src/app/api/auth/[...all]/route");
const { setCodeSendTimingForTests, settleCodeSendsForTests } = await import("../../src/server/auth-route");
const { closeDatabase } = await import("../../src/server/db/client");
const { closeProvisioningDatabase, withProvisioning } = await import("../../src/server/db/provisioning");
const { GET: paymentsGET } = await import("../../src/app/api/control/payments/route");
const { GENERIC_CODE_ERROR, NEUTRAL_CODE_SENT } = await import("../../src/server/passwordless");

let ids: Record<string, string>;
let orgs: Record<string, string>;
let n = 0;
const ip = () => `203.0.113.${(n++ % 250) + 1}`;
const q = async <T = Record<string, unknown>>(text: ReturnType<typeof sql>) => (await ownerDb().execute(text)).rows as T[];
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c));
const sessionCookie = (res: Response) => cookiesOf(res).filter((c) => c.includes("session_token")).join("; ");
const errorCode = async (r: Response) => { const b = (await r.clone().json()) as { error?: { code?: string }; code?: string }; return b.error?.code ?? b.code; };

function auth(path: string, body: unknown, o: { cookie?: string; from?: string } = {}) {
  return authPOST(new Request(`${ORIGIN}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": o.from ?? ip(), ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: JSON.stringify(body),
  }));
}
const sendCode = (email: string, from?: string) => auth("/email-otp/send-verification-otp", { email, type: "sign-in" }, { from });
const enterCode = (email: string, otp: string, from?: string) => auth("/sign-in/email-otp", { email, otp }, { from });
const payments = (cookie: string, org = "lumen-demo") => paymentsGET(new Request(`${ORIGIN}/api/control/payments`, { headers: { cookie: `${cookie}; clearline_org=${org}` } }));
/** The newest sign-in code e-mailed to `to` (read from the local outbox as the owner, as an inbox would). */
async function codeFor(to: string): Promise<string | null> {
  const m = (await readOutbox(OWNER_URL, to)).filter((x) => x.kind === "sign_in_code").at(-1);
  return m ? (/code is ([0-9]{6})\./.exec(m.text)?.[1] ?? null) : null;
}
const codeCount = async (to: string) => (await readOutbox(OWNER_URL, to)).filter((x) => x.kind === "sign_in_code").length;
async function invite(email: string, org: "lumen" | "harbour" | "kangaroo", role: string, expiresIn = "3 days") {
  // an already-expired invitation was created earlier (the table requires expires_at > created_at)
  await ownerDb().execute(sql`insert into org_invitations (org_id, email, role, token_sha256, invited_via, created_at, expires_at)
    values (${orgs[org]}, ${email}, ${role}, encode(sha256(convert_to(${`${email}-${org}-${Date.now()}-${n++}`}, 'UTF8')), 'hex'), 'cli',
      now() - interval '1 day', now() + ${expiresIn}::interval)`);
}
/** Sign in with an e-mailed code end to end; returns the session cookie. */
async function signInByCode(email: string): Promise<string> {
  expect((await sendCode(email)).status).toBe(200);
  const code = await codeFor(email);
  expect(code, `a code for ${email}`).toMatch(/^[0-9]{6}$/);
  const r = await enterCode(email, code!);
  expect(r.status, await r.clone().text()).toBe(200);
  return sessionCookie(r);
}

// ---- Google: the start (state cookie, Google URL), then the callback with a faked token exchange ------------------
async function googleSignIn(u: GoogleUser | null, from = ip()): Promise<{ location: string; cookie: string; start: Response }> {
  const start = await auth("/sign-in/social", { provider: "github", callbackURL: "https://evil.example/", scopes: ["https://www.googleapis.com/auth/drive"], idToken: { token: "x" } }, { from });
  expect(start.status, await start.clone().text()).toBe(200);
  const { url } = (await start.clone().json()) as { url: string };
  const auth_url = new URL(url);
  const state = auth_url.searchParams.get("state")!;
  googleUser = u;
  const cb = await authGET(new Request(`${ORIGIN}/api/auth/callback/google?code=fictional-code&state=${encodeURIComponent(state)}`, { headers: { cookie: cookiesOf(start).join("; "), "x-forwarded-for": from } }));
  googleUser = null;
  expect([302, 307]).toContain(cb.status);
  return { location: cb.headers.get("location") ?? "", cookie: sessionCookie(cb), start };
}

beforeAll(async () => {
  ids = await resetAndSeed();
  const o = await q<{ slug: string; id: string }>(sql`select slug, id from organizations`);
  const { createOrganization } = await import("../../src/server/admin");
  await createOrganization(ownerDb(), { slug: "kangaroo-demo", name: "Kangaroo National Bank (fictional)", seed: "sample" });
  const k = await q<{ id: string }>(sql`select id from organizations where slug = 'kangaroo-demo'`);
  orgs = { lumen: o.find((x) => x.slug === "lumen-demo")!.id, harbour: o.find((x) => x.slug === "harbour-demo")!.id, kangaroo: k[0].id };
  setCodeSendTimingForTests({ floorMs: 0, awaitAll: true });
});
afterAll(async () => { vi.unstubAllGlobals(); await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });
beforeEach(async () => {
  Object.assign(process.env, ON);
  delete process.env.CLEARLINE_TRUSTED_PROXY_HOPS;
  await ownerDb().execute(sql`delete from auth_rate_events`);
  await ownerDb().execute(sql`delete from login_failures`);
  setCodeSendTimingForTests({ floorMs: 0, awaitAll: true });
});

// ------------------------------------------------------------------------------------------------ email code
describe("Email me a sign-in code: invite-only, neutral, single use", () => {
  it("the send answer is identical for an invited address, a member, an unknown address and a fictional .invalid one; only the eligible get a code", async () => {
    await invite("new.person@wool-world.example", "lumen", "viewer");
    const { createUser, grantMembership } = await import("../../src/server/admin");
    await createUser(ownerDb(), { email: "someone@sample-company.invalid", name: "Fictional sample person", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: "lumen-demo", email: "someone@sample-company.invalid", role: "viewer" });
    await invite("invited@sample-company.invalid", "lumen", "viewer");
    const answers: { status: number; body: string }[] = [];
    for (const email of ["new.person@wool-world.example", "viewer@lumen.example", "nobody@coatsrus.example", "someone@sample-company.invalid", "invited@sample-company.invalid", "NEW.Person@Wool-World.example "]) {
      const r = await sendCode(email);
      answers.push({ status: r.status, body: await r.text() });
    }
    for (const a of answers) expect(a).toEqual({ status: 200, body: JSON.stringify({ status: true, message: NEUTRAL_CODE_SENT }) });
    expect(await codeCount("new.person@wool-world.example")).toBe(2); // the second request (other casing) replaces the first code
    expect(await codeCount("viewer@lumen.example")).toBe(1);
    expect(await codeCount("nobody@coatsrus.example")).toBe(0);
    expect(await codeCount("someone@sample-company.invalid")).toBe(0);
    expect(await codeCount("invited@sample-company.invalid")).toBe(0);
    // the code is stored hashed (and under a hashed identifier): the database never holds a usable code
    const code = (await codeFor("viewer@lumen.example"))!;
    const v = await q<{ identifier: string; value: string }>(sql`select identifier, value from verifications`);
    expect(v.some((r) => r.value.includes(code) || r.identifier.includes("viewer@lumen.example"))).toBe(false);
    // the e-mail: the code, its lifetime, nothing else of the account
    const mail = (await readOutbox(OWNER_URL, "viewer@lumen.example")).at(-1)!;
    expect(mail.subject).toBe(`Your Clearline sign-in code: ${code}`);
    expect(mail.text).toContain("within 10 minutes. It works once.");
  });

  it("a malformed address is refused plainly (it says nothing about any account); only the sign-in type is ever sent", async () => {
    const r = await sendCode("not-an-address");
    expect(r.status).toBe(400);
    expect(await errorCode(r)).toBe("INVALID_EMAIL");
    // asking for another type is answered as sign-in (the route fixes the type): the password-reset code path does not exist
    expect((await auth("/email-otp/send-verification-otp", { email: "viewer@lumen.example", type: "forget-password" })).status).toBe(200);
    expect((await readOutbox(OWNER_URL, "viewer@lumen.example")).at(-1)!.kind).toBe("sign_in_code");
  });

  it("an invited, new person signs in with the code: account created (verified, no password), every pending invitation accepted and audited", async () => {
    const email = "first.time@coatsrus.example";
    await invite(email, "lumen", "viewer");
    await invite(email, "harbour", "finance");
    await invite(email, "kangaroo", "viewer", "-1 hour"); // expired: never accepted
    const cookie = await signInByCode(email);
    expect(cookie).toContain("session_token");
    const [u] = await q<{ id: string; name: string; email_verified: boolean }>(sql`select id, name, email_verified from users where email = ${email}`);
    expect(u).toMatchObject({ name: "first.time", email_verified: true });
    expect(await q(sql`select provider_id from accounts where user_id = ${u.id}`)).toEqual([]); // no password, no account row
    const ms = await q<{ slug: string; role: string }>(sql`select o.slug, m.role from organization_memberships m join organizations o on o.id = m.org_id where m.user_id = ${u.id} and m.revoked_at is null order by 1`);
    expect(ms).toEqual([{ slug: "harbour-demo", role: "finance" }, { slug: "lumen-demo", role: "viewer" }]);
    const inv = await q<{ status: string; n: number }>(sql`select status, count(*)::int as n from org_invitations where email = ${email} group by status order by 1`);
    expect(inv).toEqual([{ status: "accepted", n: 2 }, { status: "pending", n: 1 }]);
    const audit = await q<{ n: number }>(sql`select count(*)::int as n from audit_events where action = 'invitation_accepted' and actor_user_id = ${u.id} and details->>'via' = 'passwordless_sign_in'`);
    expect(audit[0].n).toBe(2);
    // the session works (a Viewer has no MFA requirement)
    expect((await payments(cookie)).status).toBe(200);
  });

  it("a wrong, expired, used or unknown code and an uninvited address all get one identical refusal", async () => {
    const email = "approver@lumen.example";
    expect((await sendCode(email)).status).toBe(200);
    const code = (await codeFor(email))!;
    const wrong = code === "000000" ? "111111" : "000000";
    const bodies: string[] = [];
    const record = async (r: Response) => { expect(r.status).toBe(400); bodies.push(await r.text()); };
    await record(await enterCode(email, wrong));
    await record(await enterCode("nobody@coatsrus.example", code));
    await record(await enterCode("someone@sample-company.invalid", code));
    await record(await enterCode(email, "12ab56"));
    // correct: works once
    const ok = await enterCode(email, code);
    expect(ok.status).toBe(200);
    await record(await enterCode(email, code));
    // expired: 10 minutes
    expect((await sendCode(email)).status).toBe(200);
    const late = (await codeFor(email))!;
    await ownerDb().execute(sql`update verifications set expires_at = now() - interval '1 second' where expires_at > now() and expires_at <= now() + interval '10 minutes 5 seconds'`);
    await record(await enterCode(email, late));
    for (const b of bodies) expect(b).toBe(JSON.stringify({ error: { code: "INVALID_CODE", message: GENERIC_CODE_ERROR } }));
  });

  it("a code lives 10 minutes and dies after 3 wrong guesses (even the right code is then refused)", async () => {
    const email = "finance@lumen.example";
    expect((await sendCode(email)).status).toBe(200);
    const [row] = await q<{ secs: number }>(sql`select extract(epoch from expires_at - now())::int as secs from verifications order by created_at desc limit 1`);
    expect(row.secs).toBeGreaterThan(590);
    expect(row.secs).toBeLessThanOrEqual(600);
    const code = (await codeFor(email))!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) expect((await enterCode(email, wrong)).status).toBe(400);
    expect((await enterCode(email, code)).status).toBe(400);
    // a new code works
    expect((await sendCode(email)).status).toBe(200);
    expect((await enterCode(email, (await codeFor(email))!)).status).toBe(200);
  });

  it("send is limited per address (5 an hour, answered neutrally, nothing sent) and per network (20 an hour, a plain 429)", async () => {
    const email = "ops@lumen.example";
    const before = await codeCount(email);
    for (let i = 0; i < 7; i++) {
      const r = await sendCode(email);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ status: true, message: NEUTRAL_CODE_SENT });
    }
    expect(await codeCount(email) - before).toBe(5);
    process.env.CLEARLINE_TRUSTED_PROXY_HOPS = "1"; // the per-network limit needs a trusted client address
    const net = "198.51.100.77";
    for (let i = 0; i < 20; i++) expect((await sendCode(`walker${i}@coatsrus.example`, net)).status).toBe(200);
    const over = await sendCode("viewer@lumen.example", net);
    expect(over.status).toBe(429);
    expect(await errorCode(over)).toBe("TOO_MANY_ATTEMPTS");
  });

  it("entering codes is limited per address (10 failures in 15 minutes) and per network (30), for known and unknown addresses alike", async () => {
    for (const email of ["viewer@lumen.example", "nobody-else@coatsrus.example"]) {
      for (let i = 0; i < 10; i++) expect((await enterCode(email, "000000")).status).toBe(400);
      const r = await enterCode(email, "000000");
      expect(r.status).toBe(429);
      expect(await errorCode(r)).toBe("TOO_MANY_ATTEMPTS");
    }
    await ownerDb().execute(sql`delete from auth_rate_events`);
    process.env.CLEARLINE_TRUSTED_PROXY_HOPS = "1";
    const net = "198.51.100.88";
    for (let i = 0; i < 30; i++) expect((await enterCode(`guess${i}@coatsrus.example`, "000000", net)).status).toBe(400);
    expect((await enterCode("viewer@lumen.example", "000000", net)).status).toBe(429);
  });

  it("the answer to send takes the same minimum time for an invited and an unknown address (the work never shortens it)", async () => {
    setCodeSendTimingForTests({ floorMs: 400, awaitAll: false });
    const timed = async (email: string) => { const t = Date.now(); const r = await sendCode(email); return { ms: Date.now() - t, body: await r.text() }; };
    const a = await timed("viewer@lumen.example");
    const b = await timed("nobody-at-all@coatsrus.example");
    expect(a.ms).toBeGreaterThanOrEqual(395);
    expect(b.ms).toBeGreaterThanOrEqual(395);
    expect(a.body).toBe(b.body);
    await settleCodeSendsForTests();
  });

  it("a member whose access was revoked, or an uninvited address that somehow holds a code, cannot sign in (the hooks check again)", async () => {
    const { createUser, grantMembership } = await import("../../src/server/admin");
    const uid = await createUser(ownerDb(), { email: "leaver@lumen.example", name: "Leaver (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: "lumen-demo", email: "leaver@lumen.example", role: "viewer" });
    expect((await sendCode("leaver@lumen.example")).status).toBe(200);
    const code = (await codeFor("leaver@lumen.example"))!;
    await ownerDb().execute(sql`update organization_memberships set revoked_at = now() where user_id = ${uid}`);
    const r = await enterCode("leaver@lumen.example", code);
    expect(r.status).toBe(400);
    expect(await q(sql`select id from sessions where user_id = ${uid}`)).toEqual([]);
    // an invitation that was revoked after the code was sent: no user is created
    await invite("changed.mind@coatsrus.example", "lumen", "viewer");
    expect((await sendCode("changed.mind@coatsrus.example")).status).toBe(200);
    const c2 = (await codeFor("changed.mind@coatsrus.example"))!;
    await ownerDb().execute(sql`update org_invitations set status = 'revoked', closed_at = now() where email = 'changed.mind@coatsrus.example'`);
    expect((await enterCode("changed.mind@coatsrus.example", c2)).status).toBe(400);
    expect(await q(sql`select id from users where email = 'changed.mind@coatsrus.example'`)).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ Google
describe("Sign in with Google: invite-only, Google-verified addresses only", () => {
  it("the start ignores the client's body: Google only, Clearline's own callback, openid email profile, the account chooser", async () => {
    const { start } = await googleSignIn(null);
    const url = new URL(((await start.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback/google`);
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual(["email", "openid", "profile"]);
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("client_id")).toBe(ON.CLEARLINE_GOOGLE_CLIENT_ID);
    // the state cookie is Lax (Google returns by a cross-site navigation); the session cookie stays Strict
    expect(start.headers.getSetCookie().find((c) => /clearline\.state=/.test(c))).toMatch(/SameSite=Lax/i);
  });

  it("an uninvited Google address is refused with the neutral redirect and no account is created", async () => {
    const r = await googleSignIn({ sub: "g-uninvited-1", email: "stranger@coatsrus.example", email_verified: true, name: "Stranger" });
    expect(r.location.startsWith(`${ORIGIN}/control/sign-in?error=`)).toBe(true);
    expect(r.cookie).toBe("");
    expect(await q(sql`select id from users where email = 'stranger@coatsrus.example'`)).toEqual([]);
  });

  it("a fictional .invalid address and an address Google has not verified are refused, even when invited", async () => {
    await invite("unverified@wool-world.example", "lumen", "viewer");
    const a = await googleSignIn({ sub: "g-unverified-1", email: "unverified@wool-world.example", email_verified: false, name: "Unverified" });
    expect(a.location).toContain("/control/sign-in?error=");
    expect(a.cookie).toBe("");
    await invite("sample.viewer@sample-company.invalid", "lumen", "viewer");
    const b = await googleSignIn({ sub: "g-invalid-1", email: "sample.viewer@sample-company.invalid", email_verified: true });
    expect(b.location).toContain("/control/sign-in?error=");
    expect(await q(sql`select id from users where email in ('unverified@wool-world.example', 'sample.viewer@sample-company.invalid')`)).toEqual([]);
  });

  it("an invited person signs in with Google: account created with Google's name, invitations accepted, lands on the continue page", async () => {
    const email = "dragon.analyst@dragonbank.example";
    await invite(email, "harbour", "viewer");
    const r = await googleSignIn({ sub: "g-dragon-1", email, email_verified: true, name: "Dragon Analyst (fictional)" });
    expect(r.location).toBe(`${ORIGIN}/control/sign-in/continue`);
    expect(r.cookie).toContain("session_token");
    const [u] = await q<{ id: string; name: string; email_verified: boolean }>(sql`select id, name, email_verified from users where email = ${email}`);
    expect(u).toMatchObject({ name: "Dragon Analyst (fictional)", email_verified: true });
    expect(await q(sql`select provider_id, password from accounts where user_id = ${u.id}`)).toEqual([{ provider_id: "google", password: null }]);
    expect(await q(sql`select role from organization_memberships where user_id = ${u.id}`)).toEqual([{ role: "viewer" }]);
    expect((await payments(r.cookie, "harbour-demo")).status).toBe(200);
    // the same Google account again: signs in (linked by Google's subject)
    const again = await googleSignIn({ sub: "g-dragon-1", email, email_verified: true });
    expect(again.location).toBe(`${ORIGIN}/control/sign-in/continue`);
  });

  it("an existing password user can also use Google (linked only for a Google-verified address); the password keeps working", async () => {
    const r = await googleSignIn({ sub: "g-ops-1", email: "ops@lumen.example", email_verified: true, name: "Ops at Google" });
    expect(r.location).toBe(`${ORIGIN}/control/sign-in/continue`);
    expect((await q(sql`select provider_id from accounts where user_id = ${ids["ops@lumen.example"]} order by 1`)).map((x) => x.provider_id)).toEqual(["credential", "google"]);
    expect((await q(sql`select name from users where id = ${ids["ops@lumen.example"]}`))[0].name).toBe("ops (fictional)"); // not overwritten
    expect((await auth("/sign-in/email", { email: "ops@lumen.example", password: PASSWORD })).status).toBe(200);
    // an unverified Google address is never linked to an existing account
    const u = await googleSignIn({ sub: "g-viewer-x", email: "viewer@lumen.example", email_verified: false });
    expect(u.location).toContain("/control/sign-in?error=");
    expect((await q(sql`select provider_id from accounts where user_id = ${ids["viewer@lumen.example"]}`)).map((x) => x.provider_id)).toEqual(["credential"]);
  });

  it("a linked Google account whose person lost every membership is refused (the session hook checks again)", async () => {
    const { createUser, grantMembership } = await import("../../src/server/admin");
    const uid = await createUser(ownerDb(), { email: "former@lumen.example", name: "Former (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: "lumen-demo", email: "former@lumen.example", role: "viewer" });
    expect((await googleSignIn({ sub: "g-former-1", email: "former@lumen.example", email_verified: true })).location).toBe(`${ORIGIN}/control/sign-in/continue`);
    await ownerDb().execute(sql`update organization_memberships set revoked_at = now() where user_id = ${uid}`);
    await ownerDb().execute(sql`delete from sessions where user_id = ${uid}`);
    const r = await googleSignIn({ sub: "g-former-1", email: "former@lumen.example", email_verified: true });
    expect(r.location).toContain("/control/sign-in?error=");
    expect(await q(sql`select id from sessions where user_id = ${uid}`)).toEqual([]);
  });

  it("a callback with a forged or missing state, or a failed token exchange, ends on the neutral sign-in error", async () => {
    const forged = await authGET(new Request(`${ORIGIN}/api/auth/callback/google?code=x&state=forged-state`, { headers: { "x-forwarded-for": ip() } }));
    expect(forged.headers.get("location")).toContain("/control/sign-in?error=");
    const failed = await googleSignIn(null);
    expect(failed.location).toContain("/control/sign-in?error=");
    // nothing but Google's token endpoint was ever asked for
    expect(outbound.filter((u) => !u.startsWith(ORIGIN)).every((u) => u === "https://oauth2.googleapis.com/token")).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ MFA
describe("MFA stays mandatory after a passwordless sign-in", () => {
  it("an invited Admin and an invited Approver (signed in by code and by Google) get 403 MFA_ENROLLMENT_REQUIRED on the API and a page redirect", async () => {
    await invite("new.admin@wool-world.example", "lumen", "admin");
    await invite("new.approver@wool-world.example", "lumen", "approver");
    const admin = await signInByCode("new.admin@wool-world.example");
    const approver = (await googleSignIn({ sub: "g-approver-1", email: "new.approver@wool-world.example", email_verified: true, name: "New Approver" })).cookie;
    const { GET: exceptionsGET } = await import("../../src/app/api/control/approvals/route");
    for (const c of [admin, approver]) {
      const r = await payments(c);
      expect(r.status).toBe(403);
      expect(await errorCode(r)).toBe("MFA_ENROLLMENT_REQUIRED");
      const a = await exceptionsGET(new Request(`${ORIGIN}/api/control/approvals`, { headers: { cookie: `${c}; clearline_org=lumen-demo` } }));
      expect(a.status).toBe(403);
      expect(await errorCode(a)).toBe("MFA_ENROLLMENT_REQUIRED");
      expect(await pageRedirect(c)).toBe("/control/security?required=enrol");
    }
  });

  it("an enrolled Approver signing in by code must still prove the second factor (403 MFA_VERIFICATION_REQUIRED, page redirect) until a TOTP step-up", async () => {
    const cookie = await signInByCode("approver2@lumen.example");
    const r = await payments(cookie);
    expect(await errorCode(r)).toBe("MFA_VERIFICATION_REQUIRED");
    expect(await pageRedirect(cookie)).toBe("/control/security?required=verify");
    await ownerDb().execute(sql`delete from auth_rate_events where scope = 'totp_used'`);
    expect((await auth("/two-factor/verify-totp", { code: totp() }, { cookie })).status).toBe(200);
    expect((await payments(cookie)).status).toBe(200);
  });

  it("enrolment without a password works for a passwordless user only within 10 minutes of signing in; a password user still needs the password", async () => {
    const cookie = await signInByCode("new.admin@wool-world.example");
    const [u] = await q<{ id: string }>(sql`select id from users where email = 'new.admin@wool-world.example'`);
    // a stale sign-in: refused
    await ownerDb().execute(sql`update sessions set created_at = now() - interval '11 minutes' where user_id = ${u.id}`);
    const stale = await auth("/two-factor/enable", {}, { cookie });
    expect(stale.status).toBe(403);
    expect(await errorCode(stale)).toBe("REAUTHENTICATION_REQUIRED");
    await ownerDb().execute(sql`update sessions set created_at = now() where user_id = ${u.id}`);
    const fresh = await auth("/two-factor/enable", { password: "ignored-for-passwordless" }, { cookie });
    expect(fresh.status, await fresh.clone().text()).toBe(200);
    const uri = ((await fresh.json()) as { totpURI: string }).totpURI;
    const secret = new URL(uri).searchParams.get("secret")!;
    const { base32decode, totp: totpOf } = await import("../support/totp");
    const on = await auth("/two-factor/verify-totp", { code: totpOf(base32decode(secret)) }, { cookie });
    expect(on.status).toBe(200);
    expect((await q(sql`select two_factor_enabled from users where id = ${u.id}`))[0].two_factor_enabled).toBe(true);
    expect((await payments(sessionCookie(on) || cookie)).status).toBe(200); // turning MFA on renews the session
    expect(await q(sql`select provider_id from accounts where user_id = ${u.id}`)).toEqual([]); // still no password
    // a password user without MFA: the password is still required
    const { createUser, grantMembership } = await import("../../src/server/admin");
    await createUser(ownerDb(), { email: "pw.admin@lumen.example", name: "PW Admin (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: "lumen-demo", email: "pw.admin@lumen.example", role: "admin" });
    const pw = await signInByCode("pw.admin@lumen.example");
    const none = await auth("/two-factor/enable", {}, { cookie: pw });
    expect(none.status).toBe(400);
    expect(await none.text()).toMatch(/INVALID_PASSWORD/);
    expect((await auth("/two-factor/enable", { password: PASSWORD }, { cookie: pw })).status).toBe(200);
  });
});

/** Where /control pages send this session (pageContext is what every /control page runs first). */
async function pageRedirect(cookie: string): Promise<string | null> {
  vi.resetModules();
  vi.doMock("next/headers", () => ({
    headers: async () => new Headers({ cookie: `${cookie}; clearline_org=lumen-demo` }),
    cookies: async () => ({ get: (k: string) => (k === "clearline_org" ? { name: k, value: "lumen-demo" } : undefined) }),
  }));
  try {
    const { pageContext } = await import("../../src/server/control-page");
    await pageContext();
    return null;
  } catch (e) {
    const d = (e as { digest?: string }).digest ?? "";
    return /^NEXT_REDIRECT;[a-z]+;([^;]+);/.exec(d)?.[1] ?? `not a redirect: ${(e as Error).message}`;
  } finally { vi.doUnmock("next/headers"); }
}

// ------------------------------------------------------------------------------------------------ roles and gating
describe("database functions and gating", () => {
  it("only the provisioning login may call the new functions; the runtime and jobs logins may not", async () => {
    for (const url of [process.env.CLEARLINE_TEST_RUNTIME_URL!, process.env.CLEARLINE_TEST_JOBS_URL!]) {
      const pool = new Pool({ connectionString: url, max: 1 });
      try {
        await expect(pool.query("select prov_signin_eligible('viewer@lumen.example')")).rejects.toThrow(/permission denied/);
        await expect(pool.query("select prov_accept_pending_invitations('x')")).rejects.toThrow(/permission denied/);
      } finally { await pool.end(); }
    }
    const priv = await q<{ f: string; runtime: boolean; prov: boolean }>(sql`select p.proname as f, has_function_privilege('clearline_runtime', p.oid, 'EXECUTE') as runtime,
      has_function_privilege('clearline_provisioning', p.oid, 'EXECUTE') as prov from pg_proc p where p.proname in ('prov_signin_eligible', 'prov_accept_pending_invitations') order by 1`);
    expect(priv).toEqual([{ f: "prov_accept_pending_invitations", runtime: false, prov: true }, { f: "prov_signin_eligible", runtime: false, prov: true }]);
  });

  it("eligibility: pending unexpired invitation, active member or platform operator; never .invalid, revoked or expired", async () => {
    const eligible = async (e: string) => (await withProvisioning({}, (tx) => tx.call("prov_signin_eligible", [e])))[0].prov_signin_eligible;
    await invite("pending.one@kangaroo-bank.example", "harbour", "viewer");
    await invite("expired.one@kangaroo-bank.example", "harbour", "viewer", "-1 minute");
    expect(await eligible("pending.one@kangaroo-bank.example")).toBe(true);
    expect(await eligible(" Pending.One@Kangaroo-Bank.example")).toBe(true);
    expect(await eligible("expired.one@kangaroo-bank.example")).toBe(false);
    expect(await eligible("viewer@lumen.example")).toBe(true);
    expect(await eligible("someone@sample-company.invalid")).toBe(false);
    expect(await eligible("nobody@coatsrus.example")).toBe(false);
    expect(await eligible("")).toBe(false);
    const { createUser } = await import("../../src/server/admin");
    const { grantPlatformOperator } = await import("../../src/server/onboarding/operator");
    await createUser(ownerDb(), { email: "operator@clearline-platform.example", name: "Operator (fictional)", password: PASSWORD });
    expect(await eligible("operator@clearline-platform.example")).toBe(false);
    await grantPlatformOperator(ownerDb(), "operator@clearline-platform.example");
    expect(await eligible("operator@clearline-platform.example")).toBe(true);
  });

  it("accepting pending invitations is only for the transaction's own user", async () => {
    const other = ids["viewer@lumen.example"];
    await expect(withProvisioning({ userId: ids["ops@lumen.example"] }, (tx) => tx.call("prov_accept_pending_invitations", [other]))).rejects.toThrow(/only for the signed-in user/i);
    await expect(withProvisioning({}, (tx) => tx.call("prov_accept_pending_invitations", [other]))).rejects.toThrow(/only for the signed-in user/i);
    expect((await withProvisioning({ userId: other }, (tx) => tx.call("prov_accept_pending_invitations", [other])))[0].prov_accept_pending_invitations).toBe(0);
  });

  it("password sign-in is unchanged with the methods on (and a passwordless user has no password to sign in with)", async () => {
    expect((await auth("/sign-in/email", { email: "viewer@lumen.example", password: PASSWORD })).status).toBe(200);
    expect((await auth("/sign-in/email", { email: "viewer@lumen.example", password: "wrong-password-0000" })).status).toBe(401);
    expect((await auth("/sign-in/email", { email: "first.time@coatsrus.example", password: PASSWORD })).status).toBe(401);
  });

  it("with no settings, every new endpoint answers 404 (and the plugin's other endpoints are always 404)", async () => {
    for (const p of ["/email-otp/check-verification-otp", "/email-otp/verify-email", "/email-otp/request-password-reset", "/forget-password/email-otp", "/email-otp/reset-password", "/email-otp/request-email-change", "/email-otp/change-email", "/sign-in/oauth2", "/link-social"]) {
      expect((await auth(p, { email: "viewer@lumen.example", otp: "000000" })).status, p).toBe(404);
    }
    for (const k of Object.keys(ON)) delete process.env[k];
    for (const p of ["/email-otp/send-verification-otp", "/sign-in/email-otp", "/sign-in/social"]) {
      expect((await auth(p, { email: "viewer@lumen.example", otp: "000000", type: "sign-in", provider: "google" })).status, p).toBe(404);
    }
    expect((await authGET(new Request(`${ORIGIN}/api/auth/callback/google?code=x&state=y`))).status).toBe(404);
    // password sign-in still works
    expect((await auth("/sign-in/email", { email: "viewer@lumen.example", password: PASSWORD })).status).toBe(200);
    // the two-factor set-up asks a password user for the password, as before
    Object.assign(process.env, ON);
    await settleCodeSendsForTests();
  });
});
