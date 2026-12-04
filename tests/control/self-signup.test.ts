/**
 * v1/self-serve part A: self sign-up ("Create your account", CLEARLINE_SELF_SIGNUP=1) against PostgreSQL 16 and the REAL
 * route handlers, Better Auth configuration, database hooks and prov_selfserve_signup (drizzle/0101).
 *
 * Covered: a new, isolated organisation (row-level security both ways) with its creator as Admin and a Viewer of the
 * current sample company; the e-mail is always verified first (code and password ways create nothing before the code;
 * Google only for an address Google verified); disposable addresses; limits per network and per address; no account
 * enumeration; the Terms acceptance (version and time, refused without the tick); every field checked on the server;
 * the 24-hour MFA grace for the creator only, then enforced (the organisation's created_at is moved back); a passkey
 * as the second factor; Turnstile on and off; normal sign-in still invite-only; the database function's own checks.
 *
 * Google and Cloudflare are never called: their endpoints are answered by a fake fetch. The local outbox stands in
 * for Resend. All people, companies, addresses, client ids and secrets are fictional, test-only values.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { readOutbox } from "../support/email-outbox";
import { SoftAuthenticator } from "../support/soft-authenticator";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
const ON = {
  CLEARLINE_SELF_SIGNUP: "1",
  CLEARLINE_EMAIL_SENDER: "outbox",
  CLEARLINE_GOOGLE_CLIENT_ID: "fictional-client-id.apps.example",
  CLEARLINE_GOOGLE_CLIENT_SECRET: "fictional-test-only-client-secret",
};
Object.assign(process.env, ON);
const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const OWNER_URL = process.env.CLEARLINE_TEST_OWNER_URL!;
const TURNSTILE = { CLEARLINE_TURNSTILE_SITE_KEY: "1x-fictional-site-key", CLEARLINE_TURNSTILE_SECRET_KEY: "1x-fictional-secret-key" };

// ---- fake Google token endpoint and fake Cloudflare siteverify (no network) --------------------------------------
type GoogleUser = { sub: string; email: string; email_verified: boolean; name?: string };
let googleUser: GoogleUser | null = null;
const siteverify: { secret: string | null; response: string | null }[] = [];
const realFetch = globalThis.fetch;
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unsignedIdToken = (u: GoogleUser) => `${b64u({ alg: "RS256", kid: "fictional", typ: "JWT" })}.${b64u({ iss: "https://accounts.google.com", aud: ON.CLEARLINE_GOOGLE_CLIENT_ID, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...u })}.c2ln`;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://oauth2.googleapis.com/token") {
    if (!googleUser) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ access_token: "fictional-access-token", expires_in: 3599, scope: "openid email profile", token_type: "Bearer", id_token: unsignedIdToken(googleUser) }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
    const body = new URLSearchParams(String(init?.body ?? ""));
    siteverify.push({ secret: body.get("secret"), response: body.get("response") });
    const token = body.get("response");
    const host = new URL(ORIGIN).hostname;
    const answer = token === "fictional-pass" ? { success: true, hostname: host, action: "sign-up" }
      : token === "fictional-other-action" ? { success: true, hostname: host, action: "login" }
      : token === "fictional-other-host" ? { success: true, hostname: "evil.example", action: "sign-up" }
      : token === "fictional-unavailable" ? null
      : { success: false, "error-codes": ["invalid-input-response"] };
    if (!answer) return new Response("unavailable", { status: 503 });
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (/^https?:\/\//.test(url) && !url.startsWith(ORIGIN)) throw new Error(`test refused an outbound request to ${new URL(url).host}`);
  return realFetch(input as RequestInfo, init);
});

const { POST: authPOST, GET: authGET } = await import("../../src/app/api/auth/[...all]/route");
const { setCodeSendTimingForTests } = await import("../../src/server/auth-route");
const { closeDatabase } = await import("../../src/server/db/client");
const { closeProvisioningDatabase, withProvisioning } = await import("../../src/server/db/provisioning");
const { withTenant } = await import("../../src/server/tenant");
const { GET: paymentsGET } = await import("../../src/app/api/control/payments/route");
const { GET: securityGET } = await import("../../src/app/api/control/security/route");
const { POST: securityPOST } = await import("../../src/app/api/control/security/[action]/route");
const { NEUTRAL_SIGN_UP_SENT, GENERIC_SIGN_UP_CODE_ERROR, setSignUpFloorForTests } = await import("../../src/server/self-signup/signup");
// siteverify goes through the SSRF-safe client: a fixed, public, fictional DNS answer (no lookup leaves the machine)
(await import("../../src/server/self-signup/turnstile")).setTurnstileDepsForTests({ lookup: async () => [{ address: "104.16.0.1", family: 4 }] });
const { NEUTRAL_CODE_SENT } = await import("../../src/server/passwordless");
const { POLICY_VERSION } = await import("../../src/lib/clearline/legal");
const { currentSession } = await import("../../src/server/auth");

let ids: Record<string, string>;
let sampleOrg: { id: string; slug: string };
let n = 0;
const ip = () => `203.0.113.${(n++ % 250) + 1}`;
const q = async <T = Record<string, unknown>>(text: ReturnType<typeof sql>) => (await ownerDb().execute(text)).rows as T[];
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c));
const sessionCookie = (res: Response) => cookiesOf(res).filter((c) => c.includes("session_token")).join("; ");
const errorOf = async (r: Response) => { const b = (await r.clone().json()) as { error?: { code?: string }; code?: string; fields?: Record<string, string> }; return { code: b.error?.code ?? b.code, fields: b.fields }; };

function auth(path: string, body: unknown, o: { cookie?: string; from?: string } = {}) {
  return authPOST(new Request(`${ORIGIN}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": o.from ?? ip(), ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: JSON.stringify(body),
  }));
}
const payments = (cookie: string, org: string) => paymentsGET(new Request(`${ORIGIN}/api/control/payments`, { headers: { cookie: `${cookie}; clearline_org=${org}` } }));
const security = async (cookie: string) => (await securityGET(new Request(`${ORIGIN}/api/control/security`, { headers: { cookie } }))).json() as Promise<Record<string, unknown>>;
const sec = (action: string, body: unknown, cookie: string) => securityPOST(new Request(`${ORIGIN}/api/control/security/${action}`, {
  method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "idempotency-key": `sec-${Date.now()}-${n++}`, "x-forwarded-for": ip(), cookie }, body: JSON.stringify(body),
}), { params: Promise.resolve({ action }) });

/** A complete, valid form (fictional company). */
const form = (o: Record<string, unknown> = {}) => ({ method: "code", email: `owner.${n++}@coatsrus.example`, name: "Wren Walker (fictional)", company: "Coats R Us Trading (fictional)", country: "SG", timezone: "Asia/Singapore", currency: "SGD", terms: true, ...o });
const start = (body: unknown, from?: string, cookie?: string) => auth("/clearline/create-account/start", body, { from, cookie });
const verify = (code: string, cookie: string, from?: string) => auth("/clearline/create-account/verify", { code }, { cookie, from });
const mail = async (to: string, kind: string) => (await readOutbox(OWNER_URL, to)).filter((x) => x.kind === kind);
async function codeFor(to: string): Promise<string | null> {
  const m = (await mail(to, "sign_up_code")).at(-1);
  return m ? (/code is ([0-9]{6})\./.exec(m.text)?.[1] ?? null) : null;
}
/** The full code journey: returns the session cookie, the selected organisation and the new user's id. */
async function signUpByCode(o: Record<string, unknown> = {}) {
  const f = form(o);
  const s = await start(f);
  expect(s.status, await s.clone().text()).toBe(200);
  const ticket = cookiesOf(s).join("; ");
  const code = await codeFor(String(f.email));
  expect(code, "a sign-up code").toMatch(/^[0-9]{6}$/);
  const v = await verify(code!, ticket);
  expect(v.status, await v.clone().text()).toBe(200);
  const body = (await v.clone().json()) as { orgSlug: string; redirect: string };
  const [u] = await q<{ id: string }>(sql`select id from users where email = ${String(f.email)}`);
  return { f, res: v, cookie: sessionCookie(v), orgSlug: body.orgSlug, redirect: body.redirect, userId: u.id, setCookies: v.headers.getSetCookie() };
}

// ---- Google: start the sign-up (ticket cookie), then "Sign in with Google" with it, then the faked callback -------
async function googleFlow(u: GoogleUser, o: { ticket?: string | null } = {}) {
  const from = ip();
  let ticket = o.ticket ?? "";
  if (o.ticket === undefined) {
    const s = await start(form({ method: "google", email: undefined }), from);
    expect(s.status, await s.clone().text()).toBe(200);
    expect(await s.clone().json()).toEqual({ status: true });
    ticket = cookiesOf(s).join("; ");
  }
  const g = await auth("/sign-in/social", { provider: "google" }, { from, cookie: ticket || undefined });
  expect(g.status, await g.clone().text()).toBe(200);
  const state = new URL(((await g.clone().json()) as { url: string }).url).searchParams.get("state")!;
  googleUser = u;
  const cb = await authGET(new Request(`${ORIGIN}/api/auth/callback/google?code=fictional-code&state=${encodeURIComponent(state)}`, { headers: { cookie: [...cookiesOf(g), ticket].filter(Boolean).join("; "), "x-forwarded-for": from } }));
  googleUser = null;
  expect([302, 307]).toContain(cb.status);
  return { location: cb.headers.get("location") ?? "", cookie: sessionCookie(cb) };
}

beforeAll(async () => {
  ids = await resetAndSeed();
  // a current sample company (finished, not retired) and an older, retired one: sign-up joins the current one only
  const mk = async (slug: string, code: string, retired: boolean, ago: string) => {
    const [o] = await q<{ id: string }>(sql`insert into organizations (slug, name, timezone, fictional, kind, data_mode)
      values (${slug}, 'Sample company (fictional)', 'Asia/Singapore', true, 'merchant', 'sample_company') returning id`);
    await ownerDb().execute(sql`insert into sample_companies (org_id, code, created_by, created_at, units_done, units_total, finished_at, retired_at, retired_by)
      values (${o.id}, ${code}, ${ids["ops@lumen.example"]}, now() - ${ago}::interval, 1, 1, now() - ${ago}::interval,
        ${retired ? sql`now()` : sql`null`}, ${retired ? ids["ops@lumen.example"] : null})`);
    return o.id;
  };
  await mk("sample-old1", "old1", true, "2 days");
  sampleOrg = { id: await mk("sample-cur1", "cur1", false, "1 day"), slug: "sample-cur1" };
  setCodeSendTimingForTests({ floorMs: 0, awaitAll: true });
  setSignUpFloorForTests(0);
});
afterAll(async () => { vi.unstubAllGlobals(); await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });
beforeEach(async () => {
  Object.assign(process.env, ON);
  for (const k of Object.keys(TURNSTILE)) delete process.env[k];
  delete process.env.CLEARLINE_TRUSTED_PROXY_HOPS;
  await ownerDb().execute(sql`delete from auth_rate_events`);
  setSignUpFloorForTests(0);
});

// ------------------------------------------------------------------------------------------------ the code way
describe("Create your account with an e-mailed code", () => {
  it("creates an isolated live organisation: Admin of it, Viewer of the current sample company, Terms stored, lands on Get started", async () => {
    const before = Date.now();
    const r = await signUpByCode({ company: "Wool World Exports (fictional)", country: "AE", timezone: "Asia/Dubai", currency: "AED" });
    expect(r.redirect).toBe("/control/merchant/getting-started");
    expect(r.orgSlug).toMatch(/^wool-world-exports-fictional(-[0-9a-f]{6})?$/);
    expect(r.cookie).toContain("session_token");
    // the new organisation is selected (the same selection cookie as the organisation switcher)
    expect(r.setCookies.some((c) => c.startsWith(`clearline_org=${r.orgSlug};`))).toBe(true);
    const [u] = await q(sql`select name, email_verified from users where id = ${r.userId}`);
    expect(u).toEqual({ name: "Wren Walker (fictional)", email_verified: true });
    expect(await q(sql`select provider_id from accounts where user_id = ${r.userId}`)).toEqual([]); // no password
    const [org] = await q<{ id: string }>(sql`select id, name, kind, data_mode, fictional, timezone, provider_org_id from organizations where slug = ${r.orgSlug}`);
    expect(org).toMatchObject({ name: "Wool World Exports (fictional)", kind: "merchant", data_mode: "live", fictional: false, timezone: "Asia/Dubai", provider_org_id: null });
    expect(await q(sql`select o.slug, m.role from organization_memberships m join organizations o on o.id = m.org_id where m.user_id = ${r.userId} order by o.slug`))
      .toEqual([{ slug: "sample-cur1", role: "viewer" }, { slug: r.orgSlug, role: "admin" }].sort((a, b) => a.slug.localeCompare(b.slug)));
    expect(await q(sql`select owner_user_id, country, base_currency from self_serve_orgs where org_id = ${org.id}`)).toEqual([{ owner_user_id: r.userId, country: "AE", base_currency: "AED" }]);
    const terms = await q<{ policy_version: string; pilot_data_clause: boolean; accepted_at: Date; org_id: string }>(sql`select policy_version, pilot_data_clause, accepted_at, org_id from terms_acceptances where user_id = ${r.userId}`);
    expect(terms).toHaveLength(1);
    expect(terms[0]).toMatchObject({ policy_version: POLICY_VERSION, pilot_data_clause: true, org_id: org.id });
    expect(new Date(terms[0].accepted_at).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(terms[0].accepted_at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect((await q(sql`select action from audit_events where org_id = ${org.id} order by seq`)).map((a) => a.action)).toEqual(expect.arrayContaining(["organization_created", "terms_accepted"]));
    // within the 24-hour grace the creator uses their organisation without MFA yet
    expect((await payments(r.cookie, r.orgSlug)).status).toBe(200);
    // the pending sign-up is spent (its identifier is stored hashed, so it is found by its JSON)
    expect(await q(sql`select id from verifications where value like ${`%"email":"${String(r.f.email)}"%`}`)).toEqual([]);
  });

  it("row-level security both ways: the new organisation sees nothing of others, and nobody else sees it", async () => {
    const a = await signUpByCode({ company: "Isolation Test One (fictional)" });
    const b = await signUpByCode({ company: "Isolation Test Two (fictional)" });
    const [orgA] = await q<{ id: string }>(sql`select id from organizations where slug = ${a.orgSlug}`);
    const [lumen] = await q<{ id: string }>(sql`select id from organizations where slug = 'lumen-demo'`);
    for (const other of ["lumen-demo", b.orgSlug]) expect((await payments(a.cookie, other)).status, other).not.toBe(200);
    expect((await payments(b.cookie, a.orgSlug)).status).not.toBe(200);
    // as the runtime login: A's user in Lumen's context, and Lumen's Admin in A's context, read no rows
    const read = (userId: string, orgId: string, table: string) => withTenant({ userId, orgId }, (tx) => tx.execute(sql.raw(`select org_id from ${table}`)), { read: true }).then((x) => x.rows, (e: Error) => e.message);
    for (const t of ["self_serve_orgs", "payments", "merchant_entities", "terms_acceptances"]) {
      const asA = await read(a.userId, lumen.id, t);
      expect(Array.isArray(asA) ? asA : [], t).toEqual([]);
      const asLumen = await read(ids["admin@lumen.example"], orgA.id, t);
      expect(Array.isArray(asLumen) ? asLumen : [], t).toEqual([]);
    }
    expect((await read(a.userId, orgA.id, "self_serve_orgs") as unknown[]).length).toBe(1);
    // and no login writes self_serve_orgs or terms_acceptances directly
    await expect(withTenant({ userId: a.userId, orgId: orgA.id }, (tx) => tx.execute(sql`update self_serve_orgs set max_members = 500`))).rejects.toThrow();
    await expect(withTenant({ userId: a.userId, orgId: orgA.id }, (tx) => tx.execute(sql`delete from terms_acceptances`))).rejects.toThrow();
    expect(await q(sql`select max_members from self_serve_orgs where org_id = ${orgA.id}`)).toEqual([{ max_members: 5 }]);
    expect((await q(sql`select count(*)::int as n from terms_acceptances where user_id = ${a.userId}`))[0].n).toBe(1);
  });

  it("the same company name twice gets two organisations with distinct slugs", async () => {
    const a = await signUpByCode({ company: "Same Name Ltd (fictional)" });
    const b = await signUpByCode({ company: "Same Name Ltd (fictional)" });
    expect(a.orgSlug).not.toBe(b.orgSlug);
    expect(a.orgSlug.startsWith("same-name-ltd-fictional")).toBe(true);
    expect(b.orgSlug.startsWith("same-name-ltd-fictional")).toBe(true);
  });

  it("a wrong, expired or unknown code creates nothing; after 3 wrong codes even the right one is refused", async () => {
    const f = form();
    const s = await start(f);
    const ticket = cookiesOf(s).join("; ");
    const code = (await codeFor(String(f.email)))!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) {
      const r = await verify(wrong, ticket);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ code: "INVALID_CODE", message: GENERIC_SIGN_UP_CODE_ERROR });
    }
    expect((await verify(code, ticket)).status).toBe(400);
    expect((await verify(code, "")).status).toBe(400); // no ticket
    expect(await q(sql`select id from users where email = ${String(f.email)}`)).toEqual([]);
    // an expired code
    const g = form();
    const t2 = cookiesOf(await start(g)).join("; ");
    const c2 = (await codeFor(String(g.email)))!;
    await ownerDb().execute(sql`update verifications set value = jsonb_set(value::jsonb, '{codeExpiresAt}', to_jsonb((now() - interval '1 minute')::text))::text where value like ${`%"email":"${String(g.email)}"%`}`);
    expect((await verify(c2, t2)).status).toBe(400);
    expect(await q(sql`select id from users where email = ${String(g.email)}`)).toEqual([]);
    // a code is single use: a second verify after a success is refused
    const ok = form();
    const t3 = cookiesOf(await start(ok)).join("; ");
    const c3 = (await codeFor(String(ok.email)))!;
    expect((await verify(c3, t3)).status).toBe(200);
    expect((await verify(c3, t3)).status).toBe(400);
  });

  it("e-mails say what happened and contain no link that signs anyone in", async () => {
    const f = form();
    await start(f);
    const [m] = await mail(String(f.email), "sign_up_code");
    expect(m.subject).toMatch(/^Your Clearline sign-up code: [0-9]{6}$/);
    expect(m.text).not.toMatch(/https?:\/\//);
  });
});

// ------------------------------------------------------------------------------------------------ the password way
describe("Create your account with a password (verified by an e-mailed code first)", () => {
  it("nothing exists until the code is entered; then the password signs in", async () => {
    const f = form({ method: "password", password: "correct-horse-fictional-1" });
    const s = await start(f);
    expect(await s.json()).toEqual({ status: true, message: NEUTRAL_SIGN_UP_SENT });
    // no account yet: the password cannot sign in, and no row exists
    expect(await q(sql`select id from users where email = ${String(f.email)}`)).toEqual([]);
    expect((await auth("/sign-in/email", { email: f.email, password: "correct-horse-fictional-1" })).status).toBe(401);
    // the password is stored only hashed (never in the pending record as given)
    const [pending] = await q<{ value: string }>(sql`select value from verifications where value like ${`%"email":"${String(f.email)}"%`}`);
    expect(pending.value).not.toContain("correct-horse-fictional-1");
    const v = await verify((await codeFor(String(f.email)))!, cookiesOf(s).join("; "));
    expect(v.status).toBe(200);
    const [u] = await q<{ id: string; email_verified: boolean }>(sql`select id, email_verified from users where email = ${String(f.email)}`);
    expect(u.email_verified).toBe(true);
    expect(await q(sql`select provider_id from accounts where user_id = ${u.id}`)).toEqual([{ provider_id: "credential" }]);
    const signIn = await auth("/sign-in/email", { email: f.email, password: "correct-horse-fictional-1" });
    expect(signIn.status).toBe(200);
    expect((await auth("/sign-in/email", { email: f.email, password: "wrong-horse-fictional-1" })).status).toBe(401);
  });

  it("a password shorter than 12 characters is refused before anything is sent", async () => {
    const f = form({ method: "password", password: "short-1" });
    const r = await start(f);
    expect(r.status).toBe(400);
    expect((await errorOf(r)).fields).toMatchObject({ password: expect.any(String) });
    expect(await mail(String(f.email), "sign_up_code")).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ no enumeration
describe("no account enumeration", () => {
  it("an address that already has an account gets the same answer (an e-mail telling them to sign in, no code), and no second organisation", async () => {
    const answers: string[] = [];
    const fresh = form();
    for (const f of [fresh, form({ email: "viewer@lumen.example" }), form({ email: "Admin@Lumen.example" }), form({ method: "password", email: "ops@lumen.example", password: "a-long-fictional-password" })]) {
      const r = await start(f);
      answers.push(`${r.status} ${await r.text()}`);
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toBe(`200 ${JSON.stringify({ status: true, message: NEUTRAL_SIGN_UP_SENT })}`);
    expect(await mail("viewer@lumen.example", "sign_up_code")).toEqual([]);
    const [existing] = await mail("viewer@lumen.example", "sign_up_existing");
    expect(existing.subject).toBe("You already have a Clearline account");
    expect(existing.text).toContain(`${ORIGIN}/control/sign-in`);
    expect(await mail("ops@lumen.example", "sign_up_existing")).toHaveLength(1);
    // no code can work for that sign-up
    const t = cookiesOf(await start(form({ email: "finance@lumen.example" }))).join("; ");
    for (const c of ["000000", "123456"]) expect((await verify(c, t)).status).toBe(400);
    expect(await q(sql`select count(*)::int as n from organization_memberships where user_id = ${ids["finance@lumen.example"]}`)).toEqual([{ n: 1 }]);
  });

  it("the answer takes the same minimum time for a new and an existing address", async () => {
    setSignUpFloorForTests(400);
    for (const email of [`timing.${n++}@coatsrus.example`, "viewer@lumen.example"]) {
      const t0 = Date.now();
      expect((await start(form({ email }))).status).toBe(200);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(390);
    }
  });

  it("normal sign-in stays invite-only while sign-up is on: an unknown address gets no code and Google without a sign-up creates nothing", async () => {
    const r = await auth("/email-otp/send-verification-otp", { email: "unknown.person@coatsrus.example", type: "sign-in" });
    expect(await r.json()).toEqual({ status: true, message: NEUTRAL_CODE_SENT });
    expect(await mail("unknown.person@coatsrus.example", "sign_in_code")).toEqual([]);
    const g = await googleFlow({ sub: "g-nosignup-1", email: "no.ticket@coatsrus.example", email_verified: true, name: "No Ticket" }, { ticket: null });
    expect(g.location).toContain("/control/sign-in?error=");
    expect(g.cookie).toBe("");
    expect(await q(sql`select id from users where email = 'no.ticket@coatsrus.example'`)).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ Google
describe("Create your account with Google", () => {
  it("a Google-verified address: account (Google's address, the form's name), organisation, sample Viewer, signed in", async () => {
    const g = await googleFlow({ sub: "g-new-owner-1", email: "kestrel.owner@coatsrus.example", email_verified: true, name: "Kestrel at Google" });
    expect(g.location).toBe(`${ORIGIN}/control/sign-in/continue`);
    expect(g.cookie).toContain("session_token");
    const [u] = await q<{ id: string; name: string; email_verified: boolean }>(sql`select id, name, email_verified from users where email = 'kestrel.owner@coatsrus.example'`);
    expect(u).toMatchObject({ name: "Wren Walker (fictional)", email_verified: true });
    expect(await q(sql`select provider_id, password from accounts where user_id = ${u.id}`)).toEqual([{ provider_id: "google", password: null }]);
    const ms = await q<{ role: string; data_mode: string }>(sql`select m.role, o.data_mode from organization_memberships m join organizations o on o.id = m.org_id where m.user_id = ${u.id} order by m.role`);
    expect(ms).toEqual([{ role: "admin", data_mode: "live" }, { role: "viewer", data_mode: "sample_company" }]);
    expect((await q(sql`select count(*)::int as n from terms_acceptances where user_id = ${u.id}`))[0].n).toBe(1);
    // signing in with Google again later just signs in (no second organisation)
    const again = await googleFlow({ sub: "g-new-owner-1", email: "kestrel.owner@coatsrus.example", email_verified: true }, { ticket: null });
    expect(again.cookie).toContain("session_token");
    expect((await q(sql`select count(*)::int as n from self_serve_orgs where owner_user_id = ${u.id}`))[0].n).toBe(1);
  });

  it("an address Google has not verified, or a disposable one, is refused and nothing is created; the error returns to the sign-up page", async () => {
    const a = await googleFlow({ sub: "g-unverified-2", email: "unverified.owner@coatsrus.example", email_verified: false });
    expect(a.location.startsWith(`${ORIGIN}/control/sign-in/create-account?error=google`), a.location).toBe(true);
    expect(a.cookie).toBe("");
    const b = await googleFlow({ sub: "g-disposable-1", email: "throwaway@mailinator.com", email_verified: true });
    expect(b.cookie).toBe("");
    expect(await q(sql`select id from users where email in ('unverified.owner@coatsrus.example', 'throwaway@mailinator.com')`)).toEqual([]);
  });

  it("an existing member signing up with Google is simply signed in: nothing is created", async () => {
    const before = (await q(sql`select count(*)::int as n from organizations`))[0].n;
    const g = await googleFlow({ sub: "g-ops-signup", email: "ops@lumen.example", email_verified: true });
    expect(g.cookie).toContain("session_token");
    expect((await q(sql`select count(*)::int as n from organizations`))[0].n).toBe(before);
    expect(await q(sql`select org_id from self_serve_orgs where owner_user_id = ${ids["ops@lumen.example"]}`)).toEqual([]);
  });

  it("the Google ticket is single use and only for Google", async () => {
    const s = await start(form({ method: "google", email: undefined }));
    const ticket = cookiesOf(s).join("; ");
    expect((await verify("123456", ticket)).status).toBe(400); // a Google ticket has no code
    await googleFlow({ sub: "g-once-1", email: "once.owner@coatsrus.example", email_verified: true }, { ticket });
    const second = await googleFlow({ sub: "g-once-2", email: "twice.owner@coatsrus.example", email_verified: true }, { ticket });
    expect(second.cookie).toBe("");
    expect(await q(sql`select id from users where email = 'twice.owner@coatsrus.example'`)).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ validation and abuse
describe("every field is checked on the server; disposable addresses and over-limit attempts are refused", () => {
  it("refused without the Terms tick, and for a bad country, time zone, currency, name, company or e-mail", async () => {
    const pendingCount = async () => (await q<{ n: number }>(sql`select count(*)::int as n from verifications where value like '{"v":1,%'`))[0].n;
    const pendingBefore = await pendingCount();
    const cases: [Record<string, unknown>, string][] = [
      [{ terms: false }, "terms"], [{ terms: undefined }, "terms"], [{ terms: "true" }, "terms"],
      [{ country: "XX" }, "country"], [{ country: "sg" }, "country"], [{ timezone: "Mars/Olympus" }, "timezone"],
      [{ currency: "EUR" }, "currency"], [{ name: "  " }, "name"], [{ company: "x".repeat(201) }, "company"],
      [{ company: "Bad\u0007Company" }, "company"], [{ email: "not-an-address" }, "email"], [{ email: "someone@sample-company.invalid" }, "email"],
    ];
    for (const [o, field] of cases) {
      const f = form(o);
      const r = await start(f);
      expect(r.status, JSON.stringify(o)).toBe(400);
      const e = await errorOf(r);
      expect(e.code).toBe("INVALID_FIELDS");
      expect(Object.keys(e.fields ?? {}), JSON.stringify(o)).toContain(field);
    }
    // an unknown field or method is refused too; nothing pending was created and no e-mail went out
    expect((await start({ ...form(), role: "admin" })).status).toBe(400);
    expect((await start({ ...form(), method: "magic-link" })).status).toBe(400);
    expect(await pendingCount()).toBe(pendingBefore);
  });

  it("a disposable address is refused (and its sub-domains); nothing is sent", async () => {
    for (const email of ["someone@mailinator.com", "someone@eu.mailinator.com", "Someone@10MinuteMail.com"]) {
      const r = await start(form({ email }));
      expect(r.status, email).toBe(400);
      expect((await errorOf(r)).code).toBe("DISPOSABLE_EMAIL");
      expect(await mail(email.toLowerCase(), "sign_up_code")).toEqual([]);
    }
  });

  it("per address: at most 3 sign-up e-mails an hour (the answer is unchanged, nothing more is sent)", async () => {
    const email = `limited.${n++}@coatsrus.example`;
    for (let i = 0; i < 5; i++) expect(await (await start(form({ email }))).json()).toEqual({ status: true, message: NEUTRAL_SIGN_UP_SENT });
    expect(await mail(email, "sign_up_code")).toHaveLength(3);
  });

  it("per network: 10 sign-up attempts an hour, then 429; 30 failed codes in 15 minutes, then 429", async () => {
    process.env.CLEARLINE_TRUSTED_PROXY_HOPS = "1";
    const net = "198.51.100.91";
    for (let i = 0; i < 10; i++) expect((await start(i % 2 ? form() : form({ terms: false }), net)).status).toBeLessThan(429);
    const over = await start(form(), net);
    expect(over.status).toBe(429);
    expect((await errorOf(over)).code).toBe("TOO_MANY_ATTEMPTS");
    expect((await start(form(), "198.51.100.92")).status).toBe(200); // another network is unaffected
    const net2 = "198.51.100.93";
    for (let i = 0; i < 30; i++) expect((await verify("000000", "", net2)).status).toBe(400);
    expect((await verify("000000", "", net2)).status).toBe(429);
  });
});

// ------------------------------------------------------------------------------------------------ Turnstile
describe("Cloudflare Turnstile (only when both keys are set)", () => {
  it("off: no token needed and Cloudflare is never called", async () => {
    siteverify.length = 0;
    expect((await start(form())).status).toBe(200);
    expect(siteverify).toEqual([]);
  });

  it("on: the server checks every token with siteverify (secret, this host, the sign-up action) and fails closed", async () => {
    Object.assign(process.env, TURNSTILE);
    siteverify.length = 0;
    for (const token of [undefined, "fictional-bad", "fictional-other-action", "fictional-other-host", "fictional-unavailable"]) {
      const f = form({ turnstileToken: token });
      const r = await start(f);
      expect(r.status, String(token)).toBe(400);
      expect((await errorOf(r)).code).toBe("CHALLENGE_FAILED");
      expect(await mail(String(f.email), "sign_up_code")).toEqual([]);
    }
    expect(siteverify.every((c) => c.secret === TURNSTILE.CLEARLINE_TURNSTILE_SECRET_KEY)).toBe(true);
    expect(siteverify).toHaveLength(4); // a missing token is refused without calling Cloudflare
    const f = form({ turnstileToken: "fictional-pass" });
    expect((await start(f)).status).toBe(200);
    expect(await mail(String(f.email), "sign_up_code")).toHaveLength(1);
    // only one of the two keys: off
    delete process.env.CLEARLINE_TURNSTILE_SECRET_KEY;
    expect((await start(form())).status).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------------ MFA
describe("MFA: a 24-hour grace for the creator only; a passkey is a second factor", () => {
  it("the creator may use the app for 24 hours without MFA; then every API answers 403 MFA_ENROLLMENT_REQUIRED", async () => {
    const r = await signUpByCode({ company: "Grace Period Co (fictional)" });
    expect((await payments(r.cookie, r.orgSlug)).status).toBe(200);
    const st = await security(r.cookie);
    expect(st.mfaEnrolled).toBe(false);
    expect(new Date(String(st.graceUntil)).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
    await ownerDb().execute(sql`update self_serve_orgs set created_at = now() - interval '24 hours 1 minute' where org_id = (select id from organizations where slug = ${r.orgSlug})`);
    const after = await payments(r.cookie, r.orgSlug);
    expect(after.status).toBe(403);
    expect((await errorOf(after)).code).toBe("MFA_ENROLLMENT_REQUIRED");
    expect((await security(r.cookie)).graceUntil).toBeNull();
  });

  it("an Admin invited into a self-serve organisation (not its creator) must set up MFA at once", async () => {
    const r = await signUpByCode({ company: "Invited Admin Co (fictional)" });
    const { createUser, grantMembership } = await import("../../src/server/admin");
    await createUser(ownerDb(), { email: "second.admin@coatsrus.example", name: "Second Admin (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: r.orgSlug, email: "second.admin@coatsrus.example", role: "admin" });
    const s = await auth("/sign-in/email", { email: "second.admin@coatsrus.example", password: PASSWORD });
    const res = await payments(cookiesOf(s).join("; "), r.orgSlug);
    expect(res.status).toBe(403);
    expect((await errorOf(res)).code).toBe("MFA_ENROLLMENT_REQUIRED");
    // and the creator of a self-serve organisation gets no grace in another organisation where they were invited as Admin
    await grantMembership(ownerDb(), { orgSlug: "harbour-demo", email: r.f.email as string, role: "admin" });
    expect((await errorOf(await payments(r.cookie, "harbour-demo"))).code).toBe("MFA_ENROLLMENT_REQUIRED");
    expect((await security(r.cookie)).graceUntil).toBeNull();
  });

  it("a passkey alone is a second factor: registering the first one verifies the session; a later sign-in must prove it", async () => {
    const r = await signUpByCode({ method: "password", password: "passkey-owner-fictional-1", company: "Passkey First Co (fictional)" });
    const key = new SoftAuthenticator(ORIGIN);
    const opts = await auth("/clearline/passkey/register-options", {}, { cookie: r.cookie });
    expect(opts.status, await opts.clone().text()).toBe(200);
    const { challenge } = (await opts.json()) as { challenge: string };
    const reg = await auth("/clearline/passkey/register", { name: "Fictional laptop", credential: key.register(challenge) }, { cookie: r.cookie });
    expect(reg.status, await reg.clone().text()).toBe(200);
    const sess = await currentSession(new Headers({ cookie: r.cookie }));
    expect(sess).toMatchObject({ mfaEnrolled: true, totpEnabled: false });
    expect(sess?.mfaVerifiedAt).toBeInstanceOf(Date);
    expect((await payments(r.cookie, r.orgSlug)).status).toBe(200);
    // even after the grace period, the passkey satisfies the gate
    await ownerDb().execute(sql`update self_serve_orgs set created_at = now() - interval '3 days' where org_id = (select id from organizations where slug = ${r.orgSlug})`);
    expect((await payments(r.cookie, r.orgSlug)).status).toBe(200);
    // a new password sign-in has not proved the passkey yet
    const s = await auth("/sign-in/email", { email: r.f.email, password: "passkey-owner-fictional-1" });
    const c2 = sessionCookie(s);
    const wall = await payments(c2, r.orgSlug);
    expect(wall.status).toBe(403);
    expect((await errorOf(wall)).code).toBe("MFA_VERIFICATION_REQUIRED");
    const so = (await (await auth("/clearline/passkey/step-up-options", {}, { cookie: c2 })).json()) as { challenge: string };
    expect((await auth("/clearline/passkey/step-up", { credential: key.assert(so.challenge, r.userId) }, { cookie: c2 })).status).toBe(200);
    expect((await payments(c2, r.orgSlug)).status).toBe(200);
    // the only second factor cannot be removed while MFA is required
    const [pk] = await q<{ id: string }>(sql`select id from passkeys where user_id = ${r.userId}`);
    const rm = await sec("remove-passkey", { id: pk.id }, c2);
    expect(rm.status).toBe(409);
    expect((await errorOf(rm)).code).toBe("MFA_REQUIRED");
  });

  it("an older session (more than 10 minutes since sign-in) cannot add a first passkey without confirming it is them", async () => {
    const r = await signUpByCode({ company: "Stale Session Co (fictional)" });
    await ownerDb().execute(sql`update sessions set created_at = now() - interval '20 minutes' where user_id = ${r.userId}`);
    expect((await auth("/clearline/passkey/register-options", {}, { cookie: r.cookie })).status).toBe(403);
  });
});

// ------------------------------------------------------------------------------------------------ the database function
describe("prov_selfserve_signup", () => {
  it("only the provisioning login may call it; it acts only for the transaction's own user", async () => {
    for (const url of [process.env.CLEARLINE_TEST_RUNTIME_URL!, process.env.CLEARLINE_TEST_JOBS_URL!]) {
      const pool = new Pool({ connectionString: url, max: 1 });
      try {
        await expect(pool.query("select * from prov_selfserve_signup('x', 'x', 'x', null, 'x', 'x', 'SG', 'UTC', 'SGD', 'x', now(), '{}'::jsonb)")).rejects.toThrow(/permission denied/);
      } finally { await pool.end(); }
    }
    const [p] = await q(sql`select has_function_privilege('public', p.oid, 'EXECUTE') as pub, has_function_privilege('clearline_provisioning', p.oid, 'EXECUTE') as prov, p.prosecdef as definer from pg_proc p where p.proname = 'prov_selfserve_signup'`);
    expect(p).toEqual({ pub: false, prov: true, definer: true });
    const args = (userId: string, email: string, o: Partial<Record<string, unknown>> = {}) => [userId, email, "Fictional Person", null, "Direct Call Co (fictional)", "direct-call-co", "SG", "Asia/Singapore", "SGD", POLICY_VERSION, new Date(), {}].map((v, i) => (i in o ? o[i] : v));
    const call = (actor: string, a: unknown[]) => withProvisioning({ userId: actor }, (tx) => tx.call("prov_selfserve_signup", a));
    const me = "fictional-direct-user-0001";
    await expect(call("someone-else-0001", args(me, "direct.one@coatsrus.example"))).rejects.toThrow();
    for (const [i, bad] of [[6, "ZZZ"], [7, "Mars/Olympus"], [8, "EUR"], [9, "not-a-version"], [10, new Date(Date.now() - 86400_000)], [4, ""], [1, "someone@sample-company.invalid"]] as const) {
      await expect(call(me, args(me, "direct.one@coatsrus.example", { [i]: bad })), `arg ${i}`).rejects.toThrow();
    }
    // an existing user's address cannot be taken over; an existing member cannot create a second organisation
    await expect(call(me, args(me, "viewer@lumen.example"))).rejects.toThrow();
    await expect(call(ids["viewer@lumen.example"], args(ids["viewer@lumen.example"], "viewer@lumen.example"))).rejects.toThrow();
    expect(await q(sql`select id from users where id = ${me}`)).toEqual([]);
    // a valid call works once; a second organisation for the same person is refused
    const [ok] = await call(me, args(me, "direct.one@coatsrus.example"));
    expect(ok).toMatchObject({ created_user: true, sample_org_slug: "sample-cur1" });
    await expect(call(me, args(me, "direct.one@coatsrus.example", { 5: "another-slug" }))).rejects.toThrow();
  });

  it("with no current sample company, the sign-up still completes (no Viewer membership)", async () => {
    await ownerDb().execute(sql`update sample_companies set retired_at = now(), retired_by = ${ids["ops@lumen.example"]} where org_id = ${sampleOrg.id}`);
    try {
      const r = await signUpByCode({ company: "No Sample Co (fictional)" });
      expect(await q(sql`select role from organization_memberships where user_id = ${r.userId}`)).toEqual([{ role: "admin" }]);
    } finally {
      await ownerDb().execute(sql`update sample_companies set retired_at = null, retired_by = null where org_id = ${sampleOrg.id}`);
    }
  });
});

// ------------------------------------------------------------------------------------------------ switched off at runtime
describe("switched off", () => {
  it("without CLEARLINE_SELF_SIGNUP both endpoints are 404 and a Google sign-up ticket no longer admits anyone", async () => {
    const s = await start(form({ method: "google", email: undefined }));
    const ticket = cookiesOf(s).join("; ");
    delete process.env.CLEARLINE_SELF_SIGNUP;
    expect((await start(form())).status).toBe(404);
    expect((await verify("123456", ticket)).status).toBe(404);
    const g = await googleFlow({ sub: "g-off-1", email: "off.owner@coatsrus.example", email_verified: true }, { ticket });
    expect(g.location).toContain("/control/sign-in?error=");
    expect(await q(sql`select id from users where email = 'off.owner@coatsrus.example'`)).toEqual([]);
  });

  it("on, but with no way that can work (no e-mail sender, no Google): off", async () => {
    for (const k of ["CLEARLINE_EMAIL_SENDER", "CLEARLINE_GOOGLE_CLIENT_ID", "CLEARLINE_GOOGLE_CLIENT_SECRET", "RESEND_API_KEY"]) delete process.env[k];
    expect((await start(form())).status).toBe(404);
  });

  it("a method that is not configured is refused even while another one works", async () => {
    delete process.env.CLEARLINE_GOOGLE_CLIENT_ID;
    const r = await start(form({ method: "google", email: undefined }));
    expect(r.status).toBe(400);
    expect((await errorOf(r)).code).toBe("METHOD_UNAVAILABLE");
  });
});
