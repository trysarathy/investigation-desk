/**
 * v4 P1: the public demo against PostgreSQL 16. A visitor with no account reads the current sample company and nothing
 * else: every write route refuses, no real organisation's data or real person ever appears, the database refuses a write
 * and a foreign organisation by itself, and a forged, changed or expired cookie proves nothing. Fictional data only.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed, signInWithMfa } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { DEMO_COOKIE, DEMO_READ_ONLY, DEMO_VISITOR_ID } from "../../src/lib/clearline/public-demo";
import { DEMO_SECONDS, demoContext, demoSessionOf, newDemoCookie, openDemo, readDemoCookie } from "../../src/server/public-demo";
import { tenantFrom } from "../../src/server/control-http";
import { withTenant } from "../../src/server/tenant";
import { keyHash } from "../../src/server/rate-limit";
import { demoWalletLimiter, TRY_DEMO_TOO_MANY, tryWalletResponse } from "../../src/server/try-wallet";
import type { VerifyChainClient } from "../../src/lib/clearline/merchant/chain";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const q = async (s: ReturnType<typeof sql>) => (await ownerDb().execute(s)).rows as Record<string, unknown>[];
const headers = (cookie: string) => ({ cookie, origin: ORIGIN, "content-type": "application/json", "idempotency-key": "public-demo-test-0001" });
const demo = () => `${DEMO_COOKIE}=${newDemoCookie()}`;

let ids: Record<string, string>, sample: string, real: string;
beforeAll(async () => {
  ids = await resetAndSeed();
  real = String((await q(sql`select id from organizations where slug = 'lumen-demo'`))[0].id);
  sample = String((await q(sql`select id from organizations where slug = 'harbour-demo'`))[0].id);
});
afterAll(async () => { await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("the demo cookie", () => {
  it("proves a session only while it is unchanged and unexpired", () => {
    const now = Date.now(), v = newDemoCookie(now);
    expect(readDemoCookie(v, now)?.id).toMatch(/^[0-9a-f]{32}$/);
    expect(readDemoCookie(v, now + DEMO_SECONDS * 1000 + 1000)).toBeNull();
    const [id, exp, mac] = v.split(".");
    expect(readDemoCookie(`${id}.${Number(exp) + 9999}.${mac}`, now)).toBeNull();
    expect(readDemoCookie(`${"0".repeat(32)}.${exp}.${mac}`, now)).toBeNull();
    for (const bad of [undefined, "", "x", `${id}.${exp}.`, `${id}.${exp}.${"A".repeat(43)}`]) expect(readDemoCookie(bad, now)).toBeNull();
  });
  it("never counts beside a sign-in cookie, and CLEARLINE_PUBLIC_DEMO=0 switches it off", () => {
    expect(demoSessionOf(new Headers({ cookie: demo() }))).not.toBeNull();
    expect(demoSessionOf(new Headers({ cookie: `${demo()}; clearline.session_token=expired` }))).toBeNull();
    expect(demoSessionOf(new Headers({ cookie: `${demo()}; __Secure-clearline.session_token=expired` }))).toBeNull();
    process.env.CLEARLINE_PUBLIC_DEMO = "0";
    try { expect(demoSessionOf(new Headers({ cookie: demo() }))).toBeNull(); } finally { delete process.env.CLEARLINE_PUBLIC_DEMO; }
  });
});

describe("the demo workspace", () => {
  it("does not open while no sample company is finished", async () => {
    expect(await openDemo()).toBe(false);
    expect(await demoContext()).toBeNull();
    await expect(tenantFrom(new Request(`${ORIGIN}/x`, { headers: headers(demo()) }))).rejects.toMatchObject({ status: 401 });
  });

  it("opens the current sample company as a Viewer, whatever organisation the request names", async () => {
    // Harbour becomes the sample company: its two people here stand for real people who signed up (they have accounts)
    await q(sql`update organizations set data_mode = 'sample_company' where id = ${sample}`);
    await q(sql`insert into users (id, name, email, email_verified) values ('fict-1', 'Mei Tan (fictional)', 'finance-t1@sample-company.invalid', false)`);
    await q(sql`insert into organization_memberships (org_id, user_id, role) values (${sample}, 'fict-1', 'finance')`);
    await q(sql`insert into sample_companies (org_id, code, created_by, units_done, units_total, finished_at) values (${sample}, 'demo1', ${ids["ops@lumen.example"]}, 1, 1, now())`);
    expect(await openDemo()).toBe(true);
    expect(await openDemo()).toBe(true); // safe to repeat
    expect(await q(sql`select org_id, role from organization_memberships where user_id = ${DEMO_VISITOR_ID} and revoked_at is null`)).toEqual([{ org_id: sample, role: "viewer" }]);
    const ctx = await tenantFrom(new Request(`${ORIGIN}/x`, { headers: headers(`${demo()}; clearline_org=lumen-demo`) }));
    expect(ctx).toMatchObject({ orgId: sample, role: "viewer", userId: DEMO_VISITOR_ID });
  });

  it("leaves a real sign-in alone: the session's own organisation and role win", async () => {
    const cookie = await signInWithMfa("finance@lumen.example");
    expect(await tenantFrom(new Request(`${ORIGIN}/x`, { headers: headers(`${cookie}; ${demo()}`) }))).toMatchObject({ orgId: real, role: "finance" });
  });

  it("the database itself refuses a write and any other organisation", async () => {
    const ctx = (await demoContext())!;
    const write = withTenant(ctx, (tx) => tx.execute(sql`insert into audit_events (org_id, source, action, summary, at) values (${sample}, 'server', 'x', 'x', now())`));
    await expect(write).rejects.toMatchObject({ cause: { code: "25006" } }); // read_only_sql_transaction
    for (const table of ["payment_intents", "audit_events", "organizations", "organization_memberships"]) {
      const col = table === "organizations" ? "id" : "org_id";
      const r = await withTenant({ userId: ctx.userId, orgId: real }, (tx) => tx.execute(sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(col)} = ${real}`));
      expect(r.rows, table).toEqual([]);
    }
  });

  it("shows the fictional people only: no real member, no audit row by or about one", async () => {
    await q(sql`insert into audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at) values
      (${sample}, 'server', ${ids["ops@harbour.example"]}, 'note_added', 'exception', 'e1', 'by a real person', now()),
      (${sample}, 'server', null, 'membership_granted', 'user', 'u1', 'ops@harbour.example added', now()),
      (${sample}, 'server', null, 'person_invited', 'org_invitation', 'i1', 'someone@real.example invited', now()),
      (${sample}, 'server', 'fict-1', 'note_added', 'exception', 'e1', 'by a fictional person', now())`);
    const ctx = (await demoContext())!;
    const see = async (userId: string) => withTenant({ userId, orgId: sample }, async (tx) => ({
      people: (await tx.execute(sql`select user_id from organization_memberships where org_id = ${sample} order by 1`)).rows.map((r) => String(r.user_id)),
      audit: (await tx.execute(sql`select summary from audit_events where org_id = ${sample}`)).rows.map((r) => String(r.summary)),
    }), { read: true });
    const visitor = await see(ctx.userId), member = await see(ids["ops@harbour.example"]);
    expect(visitor.people).toEqual(["fict-1", DEMO_VISITOR_ID, "svc-sample-company-builder"]);
    expect(visitor.audit).toContain("by a fictional person");
    expect(visitor.audit.join("\n")).not.toMatch(/real|harbour\.example|added$/);
    expect(member.people).toHaveLength(5); // a real member still sees everyone
    expect(member.audit).toEqual(expect.arrayContaining(["by a real person", "ops@harbour.example added"]));
  });
});

describe("what a real member did in the sample company", () => {
  const did = async (userId: string) => {
    await q(sql`delete from reconciliation_schedules where org_id = ${sample}`);
    await q(sql`insert into reconciliation_schedules (org_id, entity_id, run_as) values (${sample}, 'DEMO-E1', ${userId})`);
    const see = (u: string) => withTenant({ userId: u, orgId: sample }, async (tx) => (await tx.execute(sql`select run_as from reconciliation_schedules where org_id = ${sample}`)).rows.length, { read: true });
    return { visitor: await see(DEMO_VISITOR_ID), member: await see(ids["ops@harbour.example"]) };
  };
  it("is invisible to a visitor, and still there for members", async () => {
    await q(sql`insert into merchant_entities (org_id, id, name, functional_currency, ledger, timezone) values (${sample}, 'DEMO-E1', 'Demo entity (fictional)', 'SGD', 'xero', 'Asia/Singapore')`);
    expect(await did(ids["ops@harbour.example"])).toEqual({ visitor: 0, member: 1 });
    expect(await did("fict-1")).toEqual({ visitor: 1, member: 1 }); // a fictional person's work is the demo
  });

  it("is hidden on every organisation table that names a person (a new table must add its public_demo policy)", async () => {
    // the settings tables 0122 leaves out: no content and no name, only who last saved them
    const missing = await q(sql`select c.relname from pg_class c where c.relrowsecurity and not c.relispartition
      and exists (select 1 from pg_attribute x where x.attrelid = c.oid and x.attname = 'org_id' and not x.attisdropped)
      and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'public.users'::regclass)
      and not exists (select 1 from pg_policies p where p.tablename = c.relname and p.policyname like 'public\\_demo\\_%' and p.permissive = 'RESTRICTIVE') order by 1`);
    expect(missing.map((r) => r.relname)).toEqual(["merchant_data_settings", "merchant_onboarding", "org_security_settings", "org_setup_steps", "sample_companies"]);
  });
});

describe("opening, signing in and signing out", () => {
  it("a sign-in or sign-out ends the demo in that browser", async () => {
    const { POST } = await import("../../src/app/api/auth/[...all]/route");
    const post = (p: string, body: unknown) => POST(new Request(`${ORIGIN}/api/auth/${p}`, { method: "POST", headers: { ...headers(demo()), "x-forwarded-for": "198.51.100.9" }, body: JSON.stringify(body) }));
    for (const r of [await post("sign-in/email", { email: "finance@lumen.example", password: PASSWORD }), await post("sign-out", {})]) {
      expect(r.status).toBe(200);
      expect(r.headers.getSetCookie().filter((c) => c.startsWith(`${DEMO_COOKIE}=;`) && /Max-Age=0/.test(c))).toHaveLength(1);
    }
  });
});

describe("every API route", () => {
  const root = path.resolve(__dirname, "../../src/app/api/control");
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts")).sort();
  // Public by design, with their own proof (an invitation token, a provider's signature, a pack's own file, the ledger's
  // one-time state): they read no session at all. DELETE org only forgets this browser's own organisation cookie.
  const OWN_PROOF = ["invitations/accept/route.ts", "verify/route.ts", "provider-webhooks/[connectionId]/route.ts", "merchant/ledger/callback/route.ts"];
  const params = { action: "x", id: "00000000-0000-4000-8000-000000000001", orderId: "x", connectionId: "x" };
  type Handler = (r: Request, c: unknown) => Promise<Response>;

  it("refuses the visitor on every method that writes", async () => {
    let writes = 0;
    for (const f of files.filter((x) => !OWN_PROOF.includes(x))) {
      const mod = await import(path.join(root, f)) as Record<string, Handler | undefined>;
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const h = mod[method];
        // "Try a real wallet" is the one form a visitor may send: it saves nothing and has its own limits (below)
        if (!h || ["DELETE org/route.ts", "POST merchant/wallets/try/route.ts"].includes(`${method} ${f}`)) continue;
        writes++;
        const res = await h(new Request(`${ORIGIN}/api/control/${f}`, { method, headers: headers(demo()), body: "{}" }), { params: Promise.resolve(params) });
        expect([401, 403, 404], `${method} ${f} answered ${res.status}`).toContain(res.status);
      }
    }
    expect(writes).toBeGreaterThan(50);
  }, 240_000);

  it("says why in plain words", async () => {
    const { POST } = await import("../../src/app/api/control/org/route");
    const r = await POST(new Request(`${ORIGIN}/x`, { method: "POST", headers: headers(demo()), body: "{}" }));
    expect([r.status, JSON.stringify(await r.json())]).toEqual([403, expect.stringContaining(DEMO_READ_ONLY)]);
  });

  it("never returns another organisation's name, slug, id or people on a read", async () => {
    for (const f of files.filter((x) => !OWN_PROOF.includes(x))) {
      const h = (await import(path.join(root, f)) as Record<string, Handler | undefined>).GET;
      if (!h) continue;
      const res = await h(new Request(`${ORIGIN}/api/control/${f}?orgId=${real}`, { headers: headers(`${demo()}; clearline_org=lumen-demo`) }), { params: Promise.resolve(params) });
      expect(res.status, f).toBeLessThan(500);
      expect(await res.text(), f).not.toMatch(new RegExp(`lumen|harbour\\.example|${real}`, "i"));
    }
  }, 240_000);
});

describe("Try a real wallet, for a visitor", () => {
  const address = "0x" + "ab12cd34ef".repeat(4);
  let reads = 0;
  const client = { mode: "live", incoming: async () => { reads++; return { ok: false, reason: "unavailable" }; } } as unknown as VerifyChainClient;
  const run = (session: string, ip: string | null) => tryWalletResponse({ address, days: 1 }, client, demoWalletLimiter(session, ip), { tooMany: TRY_DEMO_TOO_MANY });
  beforeEach(async () => { reads = 0; await q(sql`delete from auth_rate_events where scope like 'public_demo_%'`); });

  it("reads three wallets a session, then refuses in plain words before any chain read", async () => {
    for (let i = 0; i < 3; i++) expect((await run("s1", null)).status).toBe(200);
    const r = await run("s1", null);
    expect([r.status, reads, (await r.json() as { error: { message: string } }).error.message]).toEqual([429, 3, TRY_DEMO_TOO_MANY]);
  });
  it("counts a network across new sessions, and requests sent together", async () => {
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => run(`p${i}`, "203.0.113.7")));
    expect(all.filter((r) => r.status === 200).length).toBeLessThanOrEqual(5);
    expect((await run("another", "203.0.113.7")).status).toBe(429);
    expect((await run("elsewhere", "203.0.113.8")).status).toBe(200); // another network is not affected
  });
  it("caps every visitor together, even when no address is known", async () => {
    await q(sql`insert into auth_rate_events (scope, key_hash) select 'public_demo_wallet_all', ${keyHash("public_demo_wallet_all", "all")} from generate_series(1, 60)`);
    expect([(await run("new", null)).status, reads]).toEqual([429, 0]);
  });
  it("the route lets a visitor in, checks the form, and still refuses a foreign page", async () => {
    const { POST } = await import("../../src/app/api/control/merchant/wallets/try/route");
    const post = (h: Record<string, string>, body: unknown) => POST(new Request(`${ORIGIN}/x`, { method: "POST", headers: h, body: JSON.stringify(body) }));
    expect((await post(headers(demo()), { address: "0x1234", days: 1 })).status).toBe(400);
    expect((await post(headers(demo()), { address, days: 1 })).status).toBe(503); // live reads are off in tests
    expect((await post({ ...headers(demo()), origin: "https://other.example" }, { address, days: 1 })).status).toBe(403);
    expect((await post(headers(""), { address, days: 1 })).status).toBe(401);
  });
});

it("a retired or switched-off demo ends at once", async () => {
  await q(sql`update service_accounts set revoked_at = now() where user_id = ${DEMO_VISITOR_ID}`);
  expect(await openDemo()).toBe(false);
  await q(sql`update service_accounts set revoked_at = null where user_id = ${DEMO_VISITOR_ID}`);
  await q(sql`update sample_companies set retired_at = now(), retired_by = ${ids["ops@lumen.example"]}`);
  expect(await demoContext()).toBeNull();
  expect(await openDemo()).toBe(false);
});
