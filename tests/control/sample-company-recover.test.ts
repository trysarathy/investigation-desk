/**
 * v4 P0 (22 Dec 2026): a STUCK sample company is recoverable from the console, with no database access, against
 * PostgreSQL 16. The live one answered "Refused: Not found." to every "Continue building" and the server-side driver
 * never moved it past 0. Proves, for the console path and the cron path:
 *   - an old-shape company (no builder service-account membership, a fictional person missing: what a company made
 *     before drizzle/0111 can lack) is repaired by the next step and builds on;
 *   - a "not found" inside a step is said plainly, with the step, and recorded as SAMPLE_STEP_NOT_FOUND;
 *   - a company started from an older sample pack (98 steps) says so (SAMPLE_OLD_PACK) instead of "Not found.";
 *   - "Start a fresh sample company" replaces an UNFINISHED company: the driver builds only the fresh one, and when it is
 *     finished the old one is retired and its real members move over; "Retire this one" retires an unfinished one;
 *   - a non-operator still gets the console's 404 for all of it. Nothing is deleted. Fictional organisations and people only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeJobs, closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { useTestStorage } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { createUser } from "../../src/server/admin";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { AccessDenied, type Principal } from "../../src/server/tenant";
import { runUnit } from "../../src/server/sample-company/build";
import {
  createSampleCompany, driveSampleCompanies, resetSampleCompany, retireSampleCompany, SAMPLE_BUILDER, sampleFailures, stepSampleCompany,
} from "../../src/server/sample-company/platform";
import { SAMPLE_UNITS_TOTAL, sampleFailureText } from "../../src/lib/clearline/sample/units";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const num = async (q: ReturnType<typeof sql>) => Number((await rows(q))[0].n);
const row = async (org: string) => (await rows(sql`select units_done, units_total, finished_at, retired_at, retired_by, replaced_by, last_error_code from sample_companies where org_id = ${org}`))[0];
const ready = (org: string) => ownerDb().execute(sql`update sample_companies set lease_until = null, next_attempt_at = null where org_id = ${org}`);
/** What a company made before drizzle/0111 can lack: the builder's Admin membership, and here also its fictional Finance person. */
const oldShape = async (org: string) => {
  await ownerDb().execute(sql`update organization_memberships set revoked_at = now() where org_id = ${org} and user_id = ${SAMPLE_BUILDER.userId}`);
  await ownerDb().execute(sql`update organization_memberships m set revoked_at = now() from users u where u.id = m.user_id and m.org_id = ${org} and m.role = 'finance' and u.email like '%@sample-company.invalid'`);
};
const active = (org: string, who: "builder" | "finance") => who === "builder"
  ? num(sql`select count(*) n from organization_memberships where org_id = ${org} and user_id = ${SAMPLE_BUILDER.userId} and role = 'admin' and revoked_at is null`)
  : num(sql`select count(*) n from organization_memberships m join users u on u.id = m.user_id where m.org_id = ${org} and m.role = 'finance' and m.revoked_at is null and u.email like '%@sample-company.invalid'`);
const refusal = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { status?: number; code?: string; message: string }; } };
/** A runner that applies at most `n` units, then reports the budget spent. */
const limited = (n: number) => { let ran = 0; return async (...a: Parameters<typeof runUnit>) => (ran++ < n ? runUnit(...a) : false); };

let operator: Principal;
let stranger: Principal;

beforeAll(async () => {
  useTestStorage(true);
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  await resetBlank();
  const db = ownerDb();
  const op = await createUser(db, { email: "operator@platform-recover.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-recover.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-recover.example" };
  const st = await createUser(db, { email: "stranger@platform-recover.example", name: "Stranger (fictional)", password: PASSWORD });
  stranger = { userId: st, name: "Stranger (fictional)", email: "stranger@platform-recover.example" };
}, 120_000);
afterAll(async () => {
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

describe("recovering a stuck sample company", () => {
  let first = "";

  it("console: 'Continue building' repairs an old-shape company (builder membership, a fictional person) and builds on", async () => {
    first = (await createSampleCompany(operator)).orgId;
    await oldShape(first);
    expect(await active(first, "builder")).toBe(0);
    const r = await stepSampleCompany(operator, { orgId: first }, { budgetMs: 4_000 });
    expect(r.unitsDone).toBeGreaterThanOrEqual(1);
    expect(await active(first, "builder")).toBe(1);
    expect(await active(first, "finance")).toBe(1);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'sample_people_repaired'`)).toBe(1);
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'sample_builder_added' and details->>'repair' = 'true'`)).toBe(1);
    // a non-operator still gets the console's 404 (its existence is not disclosed)
    expect(await refusal(stepSampleCompany(stranger, { orgId: first }))).toMatchObject({ status: 404, message: "Not found." });
  }, 300_000);

  it("cron: the driver repairs the same old shape and builds on", async () => {
    await ready(first);
    await oldShape(first);
    const before = Number((await row(first)).units_done);
    const r = await driveSampleCompanies({ run: limited(1) });
    expect(r).toMatchObject({ due: 1, failed: [] });
    expect(Number((await row(first)).units_done)).toBe(before + 1);
    expect(await active(first, "builder")).toBe(1);
    expect(await active(first, "finance")).toBe(1);
  }, 300_000);

  it("a 'not found' inside a step is said plainly, with the step, and recorded (never a bare 'Not found.')", async () => {
    await ready(first);
    const notFound = async () => { throw new AccessDenied(404, "Not found."); };
    const r = await driveSampleCompanies({ run: notFound });
    expect(r.failed).toEqual([{ orgId: first, code: "SAMPLE_STEP_NOT_FOUND" }]);
    expect((await row(first)).last_error_code).toBe("SAMPLE_STEP_NOT_FOUND");
    expect(await sampleFailures(operator)).toMatchObject([{ orgId: first, code: "SAMPLE_STEP_NOT_FOUND" }]);
    expect(sampleFailureText(1, "SAMPLE_STEP_NOT_FOUND")).toMatch(/is not in this company\. Press “Start a fresh sample company”\.$/);
  });

  it("'Retire this one' retires an unfinished company (operators only, audited, nothing deleted)", async () => {
    expect(await refusal(retireSampleCompany(stranger, { orgId: first }))).toMatchObject({ status: 404 });
    await retireSampleCompany(operator, { orgId: first });
    expect(await row(first)).toMatchObject({ retired_by: operator.userId, finished_at: null });
    expect((await row(first)).retired_at).not.toBeNull();
    expect(await num(sql`select count(*) n from audit_events where org_id = ${first} and action = 'sample_company_retired'`)).toBe(1);
    expect(await num(sql`select count(*) n from organizations where id = ${first}`)).toBe(1);
    expect(await active(first, "builder")).toBe(0); // 0111's trigger takes the builder out
    expect((await driveSampleCompanies()).due).toBe(0);
  });

  it("a company from an older sample pack says so; 'Start a fresh sample company' replaces it and the driver builds only the fresh one", async () => {
    // what the live company is: 98 steps, from the sample pack before the 60-day Kestrelbay world
    const old = (await createSampleCompany(operator)).orgId;
    await ownerDb().execute(sql`update sample_companies set units_total = 98 where org_id = ${old}`);
    expect(SAMPLE_UNITS_TOTAL).not.toBe(98);
    const e = await refusal(stepSampleCompany(operator, { orgId: old }));
    expect(e).toMatchObject({ status: 409, code: "SAMPLE_OLD_PACK" });
    expect(e!.message).toContain("older version of the sample data (98 steps");
    await ready(old);
    expect((await driveSampleCompanies()).failed).toEqual([{ orgId: old, code: "SAMPLE_OLD_PACK" }]);
    expect(sampleFailureText(0, "SAMPLE_OLD_PACK", 98)).toBe("Preparation stopped at step 1 of 98: it was started from an older version of the sample data, so it cannot be finished. Press “Start a fresh sample company”.");

    const fresh = (await resetSampleCompany(operator, { orgId: old })).orgId;
    await ready(old);
    for (let i = 0; i < 400 && !(await row(fresh)).finished_at; i++) {
      const r = await driveSampleCompanies({ budgetMs: 20_000 });
      expect(r.failed).toEqual([]); // the stuck one is skipped while its replacement is built
    }
    expect(await row(fresh)).toMatchObject({ units_done: SAMPLE_UNITS_TOTAL, units_total: SAMPLE_UNITS_TOTAL });
    expect(await row(old)).toMatchObject({ replaced_by: fresh, retired_by: operator.userId });
    expect(await num(sql`select count(*) n from organization_memberships where org_id = ${fresh} and user_id = ${operator.userId} and role = 'admin' and revoked_at is null`)).toBe(1);
    expect(await num(sql`select count(*) n from organizations where id = ${old}`)).toBe(1);
  }, 900_000);
});
