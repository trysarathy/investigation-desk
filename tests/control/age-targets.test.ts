/**
 * v4 M2 (B108): an Admin sets an entity's exception age targets in Settings; the exception queue, the CSV and
 * GET /v1/exceptions use them. Against PostgreSQL 16: the database refuses a non-Admin and a target outside 1..90.
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation, updateMerchantPolicy } from "../../src/server/merchant";
import { exceptionQueue } from "../../src/server/exception-queue";
import { merchantSettings } from "../../src/server/provider";
import { apiException } from "../../src/lib/clearline/api-v1/records";
import { slaDays } from "../../src/lib/clearline/merchant/exception-queue";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext, admin: TenantContext;
let n = 0;
const key = () => `age-${++n}-${Date.now()}`;
/** The database's own message (drizzle wraps it as "Failed query"). */
const dbError = (p: Promise<unknown>) => p.then(() => "no error", (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? String(e));
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const as = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  ops = await as("ops@straits-demo.example");
  admin = await as("admin@straits-demo.example");
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

const revisionOf = async (entityId: string) =>
  Number((await run(sql`select revision from merchant_policy where org_id = ${seed.orgs.sg} and entity_id = ${entityId}`))[0].revision);

describe("exception age targets", () => {
  it("start at the defaults, so nothing changes until an Admin saves", async () => {
    const q = await exceptionQueue(ops);
    expect(q.exceptions.length).toBeGreaterThan(0);
    for (const e of q.exceptions) expect(e.targetDays).toBe(slaDays(e.type));
    const s = await merchantSettings(ops);
    expect(s.policies.every((p) => p.ageTargets.underpayment === 3 && p.ageTargets.unidentified === 5 && p.ageTargets.other === 3)).toBe(true);
  });

  it("only an Admin may change them, in the app and in the database", async () => {
    const rev = await revisionOf("ENT-SG-01");
    await expect(updateMerchantPolicy(ops, "ENT-SG-01", { ageTargetOtherDays: 1 }, rev, key())).rejects.toThrow();
    expect(await dbError(withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) => tx.execute(sql`update merchant_policy set age_target_other_days = 1, revision = revision + 1 where entity_id = 'ENT-SG-01'`))))
      .toMatch(/only by an Admin/);
    expect(await revisionOf("ENT-SG-01")).toBe(rev);
  });

  it("a target outside 1 to 90 days is refused by the app and by the database", async () => {
    const rev = await revisionOf("ENT-SG-01");
    await expect(updateMerchantPolicy(admin, "ENT-SG-01", { ageTargetOtherDays: 0 }, rev, key())).rejects.toThrow();
    await expect(updateMerchantPolicy(admin, "ENT-SG-01", { ageTargetUnidentifiedDays: 91 }, rev, key())).rejects.toThrow();
    expect(await dbError(run(sql`update merchant_policy set age_target_underpayment_days = 0, revision = revision + 1 where org_id = ${seed.orgs.sg} and entity_id = 'ENT-SG-01'`)))
      .toMatch(/age_targets_chk/);
  });

  it("an Admin's targets apply to that entity's exceptions only, in the queue and the API", async () => {
    const rev = await revisionOf("ENT-SG-01");
    const r = await updateMerchantPolicy(admin, "ENT-SG-01", { ageTargetUnderpaymentDays: 1, ageTargetUnidentifiedDays: 9, ageTargetOtherDays: 2 }, rev, key());
    expect(r.body.revision).toBe(rev + 1);
    const q = await exceptionQueue(ops);
    const mine = q.exceptions.filter((e) => e.entityId === "ENT-SG-01"), other = q.exceptions.filter((e) => e.entityId !== "ENT-SG-01");
    expect(mine.length).toBeGreaterThan(0);
    for (const e of mine) expect(e.targetDays).toBe(slaDays(e.type, { underpayment: 1, unidentified: 9, other: 2 }));
    for (const e of other) expect(e.targetDays).toBe(slaDays(e.type));
    const e = mine[0];
    expect(apiException(e).due_at).toBe(new Date(Date.parse(e.openedAt) + e.targetDays * 86_400_000).toISOString());
    const audit = await run(sql`select summary from audit_events where org_id = ${seed.orgs.sg} and action = 'merchant_policy_updated' order by at desc limit 1`);
    expect(String(audit[0]?.summary)).toMatch(/ageTargetUnderpaymentDays/);
  });
});
