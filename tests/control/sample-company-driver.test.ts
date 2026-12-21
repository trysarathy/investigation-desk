/**
 * fix/sample-company-server-build: the SERVER builds a sample company (the cron route and the worker call
 * driveSampleCompanies), against PostgreSQL 16. Proves: a failing step is recorded (reason code, time, backoff, one
 * audit event) without advancing and is retried on a later tick; two drivers at once never apply a unit twice (the
 * lease); a unit re-run after a crash leaves the same content; the driver alone finishes the company from 0 (no
 * browser); nobody can be invited into it before it is finished; the cron route is authenticated like chain-checks.
 * feat/sample-builder-service-account: the build runs as a named service account (drizzle/0111), not as the operator.
 * Fictional organisations and people only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeJobs, closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { useTestStorage } from "./upload-harness";
import { contentFingerprint } from "./sample-fingerprint";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { createUser } from "../../src/server/admin";
import { grantPlatformOperator, revokePlatformOperator } from "../../src/server/onboarding/operator";
import { RequestRefused } from "../../src/server/errors";
import type { Principal } from "../../src/server/tenant";
import { runUnit } from "../../src/server/sample-company/build";
import { sampleStatus } from "../../src/server/sample-company/shell";
import { createSampleCompany, driveSampleCompanies, SAMPLE_BUILDER, sampleCompanies, sampleFailures, stepSampleCompany } from "../../src/server/sample-company/platform";
import { invitePerson, inviteTargets } from "../../src/server/onboarding/batch";
import { SAMPLE_UNITS_TOTAL } from "../../src/lib/clearline/sample/units";
import { GET as cronGET } from "../../src/app/api/control/cron/sample-company/route";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const num = async (q: ReturnType<typeof sql>) => Number((await rows(q))[0].n);
const row = async (org: string) => (await rows(sql`select units_done, lease_until, finished_at, last_error_code, last_error_at, failures, next_attempt_at, code from sample_companies where org_id = ${org}`))[0];
/** A runner that applies at most `n` units, then reports the budget spent (as a real unit stopping at its deadline). */
const limited = (n: number, ran: string[]) => async (...a: Parameters<typeof runUnit>) => {
  if (ran.length >= n) return false;
  ran.push(a[1].kind);
  return runUnit(...a);
};
const fingerprint = async (org: string, code: string) => { const f = await contentFingerprint(org, code); delete f.sample_companies; return f; };

let operator: Principal;
let org = "";
/** What the operator did in the company by creating it: after that, every build step is the service account's. */
let creationActions: string[] = [];
const SECRET = "fictional-cron-secret-sample-0001";

beforeAll(async () => {
  useTestStorage(true);
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  await resetBlank();
  const db = ownerDb();
  const op = await createUser(db, { email: "operator@platform-drv.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-drv.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-drv.example" };
  org = (await createSampleCompany(operator)).orgId;
  creationActions = (await rows(sql`select distinct action from audit_events where org_id = ${org} and actor_user_id = ${op}`)).map((r) => String(r.action));
}, 120_000);
afterAll(async () => {
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  delete process.env.CRON_SECRET;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

describe("the server-side sample company driver", () => {
  it("records a failure in unit 0 (code, time, backoff, one audit event) without advancing, and shows it plainly", async () => {
    const fail = async () => { throw new RequestRefused(409, "PROVISIONING_NOT_CONFIGURED", "Setup is not available (a secret-looking detail: postgres://x:y@z)."); };
    const r = await driveSampleCompanies({ run: fail });
    expect(r).toMatchObject({ due: 1, stepped: 0, failed: [{ orgId: org, code: "PROVISIONING_NOT_CONFIGURED" }] });
    const s = await row(org);
    expect(s).toMatchObject({ units_done: 0, lease_until: null, finished_at: null, last_error_code: "PROVISIONING_NOT_CONFIGURED", failures: 1 });
    expect(new Date(String(s.next_attempt_at)).getTime()).toBeGreaterThan(Date.now());
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and action = 'sample_company_build_failed'`)).toBe(1);
    // no message is stored anywhere: only the code
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and (summary like '%postgres://%' or details::text like '%postgres://%')`)).toBe(0);
    // the merchant shell and the console say why, instead of a silent "0 of 98"
    const [fin] = await rows(sql`select u.id from organization_memberships m join users u on u.id = m.user_id where m.org_id = ${org} and m.role = 'finance'`);
    const status = await sampleStatus({ userId: String(fin.id), orgId: org });
    expect(status?.stopped).toBe(`Preparation stopped at step 1 of ${SAMPLE_UNITS_TOTAL}: the provisioning login is not configured on this deployment.`);
    expect(await sampleFailures(operator)).toMatchObject([{ orgId: org, code: "PROVISIONING_NOT_CONFIGURED", failures: 1 }]);
  });

  it("backs off: the next tick does nothing until the retry time, then retries (and clears the failure)", async () => {
    const before = await row(org);
    expect(await driveSampleCompanies({ run: limited(0, []) })).toMatchObject({ due: 0, stepped: 0 });
    expect((await row(org)).units_done).toBe(0);
    await ownerDb().execute(sql`update sample_companies set next_attempt_at = now() - interval '1 second' where org_id = ${org}`);
    const ran: string[] = [];
    const r = await driveSampleCompanies({ run: limited(1, ran) });
    expect(r).toMatchObject({ due: 1, stepped: 1, units: 1, failed: [] });
    expect(ran).toEqual(["setup"]);
    expect(await row(org)).toMatchObject({ units_done: 1, last_error_code: null, last_error_at: null, failures: 0, next_attempt_at: null, lease_until: null });
    expect(Number(before.failures)).toBeGreaterThanOrEqual(1);
  });

  it("refuses invitations into the unfinished sample company (not in the list; refused by any path)", async () => {
    expect((await inviteTargets(operator)).map((t) => t.id)).not.toContain(org);
    await expect(invitePerson(operator, { email: "early-guest@sample-visit.example", organisations: [{ orgId: org, role: "viewer" }] })).rejects.toThrow(/still being prepared/i);
    expect(await num(sql`select count(*) n from org_invitations where org_id = ${org}`)).toBe(0);
    // the operator's own Admin membership is unchanged
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${org} and user_id = ${operator.userId} and role = 'admin' and revoked_at is null`)).toBe(1);
  });

  it("two drivers at once never apply a unit twice (the lease)", async () => {
    const a: string[] = [], b: string[] = [];
    const [ra, rb] = await Promise.all([driveSampleCompanies({ run: limited(2, a) }), driveSampleCompanies({ run: limited(2, b) })]);
    // one holds the lease and builds; the other finds it busy (or not due any more) and applies nothing
    expect([a.length, b.length].sort()).toEqual([0, 2]);
    expect(ra.units + rb.units).toBe(2);
    expect((await row(org)).units_done).toBe(3);
    // and a console nudge while a driver holds the lease is "busy", not a second build
    await ownerDb().execute(sql`update sample_companies set lease_until = now() + interval '30 seconds' where org_id = ${org}`);
    expect(await stepSampleCompany(operator, { orgId: org })).toMatchObject({ busy: true, unitsDone: 3, timings: [] });
    expect(await driveSampleCompanies({ run: limited(5, []) })).toMatchObject({ due: 0 });
    await ownerDb().execute(sql`update sample_companies set lease_until = null where org_id = ${org}`);
  });

  it("a unit re-run after a crash (applied, progress not recorded) leaves the same content", async () => {
    const code = String((await row(org)).code);
    const after = await fingerprint(org, code);
    // the crash: unit 2 ran, but its progress was never written
    await ownerDb().execute(sql`update sample_companies set units_done = 2 where org_id = ${org}`);
    const ran: string[] = [];
    await driveSampleCompanies({ run: limited(1, ran) });
    expect(ran).toEqual(["day"]);
    expect((await row(org)).units_done).toBe(3);
    expect(await fingerprint(org, code)).toEqual(after);
  });

  it("builds as the named service account, not a person: it cannot sign in, is no operator, and the build goes on without its creator", async () => {
    // the account: a user with an .invalid address and no accounts row (no password, no social login), not an operator
    expect(await rows(sql`select id, name, email from users where id = ${SAMPLE_BUILDER.userId}`)).toEqual([{ id: SAMPLE_BUILDER.userId, name: SAMPLE_BUILDER.name, email: SAMPLE_BUILDER.email }]);
    expect(SAMPLE_BUILDER.email.endsWith(".invalid")).toBe(true);
    expect(await num(sql`select count(*) n from accounts where user_id = ${SAMPLE_BUILDER.userId}`)).toBe(0);
    expect(await num(sql`select count(*) n from platform_operators where user_id = ${SAMPLE_BUILDER.userId}`)).toBe(0);
    expect(await rows(sql`select purpose, revoked_at from service_accounts`)).toEqual([{ purpose: "sample_company_build", revoked_at: null }]);
    // Admin of the company while it is built; never counted as a real member
    expect(await rows(sql`select role from organization_memberships where org_id = ${org} and user_id = ${SAMPLE_BUILDER.userId} and revoked_at is null`)).toEqual([{ role: "admin" }]);
    expect((await sampleCompanies(operator)).find((c) => c.orgId === org)?.realMembers).toBe(1);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and action = 'sample_builder_added'`)).toBe(1);
    // the steps so far were recorded as the service account; the operator did nothing beyond creating the company
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and actor_user_id = ${SAMPLE_BUILDER.userId}`)).toBeGreaterThan(0);
    const byOperator = (await rows(sql`select distinct action from audit_events where org_id = ${org} and actor_user_id = ${operator.userId}`)).map((r) => String(r.action));
    expect(byOperator.filter((a) => !creationActions.includes(a))).toEqual([]);
    // the creator stops being a platform operator: the build goes on (before 0111 this was ACCESS_DENIED)
    await revokePlatformOperator(ownerDb(), operator.email);
    try {
      const before = Number((await row(org)).units_done);
      const r = await driveSampleCompanies({ run: limited(1, []) });
      expect(r).toMatchObject({ due: 1, stepped: 1, failed: [] });
      expect(Number((await row(org)).units_done)).toBe(before + 1);
      // ...but a person who is not an operator still cannot nudge it from the console
      await expect(stepSampleCompany(operator, { orgId: org })).rejects.toThrow();
    } finally { await grantPlatformOperator(ownerDb(), operator.email); }
    // a revoked service account builds nothing (the build fails and is recorded; nothing advances)
    await ownerDb().execute(sql`update service_accounts set revoked_at = now()`);
    try {
      const before = Number((await row(org)).units_done);
      const r = await driveSampleCompanies({ run: limited(1, []) });
      expect(r.stepped).toBe(0);
      expect(r.failed).toHaveLength(1);
      expect(Number((await row(org)).units_done)).toBe(before);
    } finally {
      await ownerDb().execute(sql`update service_accounts set revoked_at = null`);
      await ownerDb().execute(sql`update sample_companies set next_attempt_at = null where org_id = ${org}`);
    }
  });

  it("finishes the company from where it is to done with no browser, then it can be invited into", async () => {
    for (let i = 0; i < 400 && !(await row(org)).finished_at; i++) {
      const r = await driveSampleCompanies({ budgetMs: 20_000 });
      expect(r.failed).toEqual([]);
    }
    expect(await row(org)).toMatchObject({ units_done: SAMPLE_UNITS_TOTAL, last_error_code: null });
    expect((await row(org)).finished_at).not.toBeNull();
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and action = 'sample_company_finished'`)).toBe(1);
    // the world it built is the documented one (as tests/control/sample-company.test.ts): 90 runs
    expect(await num(sql`select count(*) n from reconciliation_runs where org_id = ${org}`)).toBe(120);
    expect(await driveSampleCompanies()).toMatchObject({ due: 0 });
    expect((await inviteTargets(operator)).map((t) => t.id)).toContain(org);
    // built: the service account is no longer its Admin; the operator still is
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${org} and user_id = ${SAMPLE_BUILDER.userId} and revoked_at is null`)).toBe(0);
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${org} and user_id = ${operator.userId} and role = 'admin' and revoked_at is null`)).toBe(1);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${org} and action = 'sample_builder_removed'`)).toBe(1);
  }, 900_000);
});

describe("the cron route", () => {
  const call = (auth?: string) => cronGET(new Request("http://127.0.0.1:3100/api/control/cron/sample-company", { headers: auth ? { authorization: auth } : {} }));
  it("is 401 without CRON_SECRET, with a wrong or missing bearer; with the right one it answers counts only", async () => {
    delete process.env.CRON_SECRET;
    expect((await call(`Bearer ${SECRET}`)).status).toBe(401);
    process.env.CRON_SECRET = SECRET;
    expect((await call()).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    const ok = await call(`Bearer ${SECRET}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ due: 0, stepped: 0, busy: 0, units: 0, finished: 0, failed: 0 });
  });
  it("without the provisioning login it skips (and says so) instead of failing", async () => {
    const url = process.env.DATABASE_PROVISIONING_URL;
    delete process.env.DATABASE_PROVISIONING_URL;
    try {
      const r = await call(`Bearer ${SECRET}`);
      expect(r.status).toBe(200);
      expect((await r.json()).skipped).toMatch(/provisioning login is not configured/);
    } finally { process.env.DATABASE_PROVISIONING_URL = url; }
  });
});
