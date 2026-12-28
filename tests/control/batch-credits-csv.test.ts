/**
 * v4 M3b B262 against PostgreSQL 16: a batch's "Bank credits considered" "Export CSV" (same seed as batch-bridge-csv.test.ts). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `bc-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) { if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; } throw e; }
  throw new Error(`expected refusal ${code}`);
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await runReconciliation(await ctx("ops@dunehaven-demo.example", "ae"), "ENT-AE-03", key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Batch bank credits Export CSV (B262)", () => {
  it("holds the credits the page lists in its order, the chosen one marked, and is audited", async () => {
    const { batchCreditsCsv } = await import("../../src/server/batch-credits-csv");
    const { batchBridge } = await import("../../src/server/merchant");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const b = await batchBridge(fin, "B-1125-SGD");
    expect(b.view.candidates.length).toBeGreaterThan(0);
    const r = await batchCreditsCsv(fin, "B-1125-SGD");
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("batch,bank_line,value_date,amount,currency,names_batch,amount_equals_net,chosen,why");
    expect(r.rows).toBe(b.view.candidates.length);
    expect(lines.length).toBe(b.view.candidates.length + 1);
    b.view.candidates.forEach((c, i) => expect(lines[i + 1].startsWith(`B-1125-SGD,${c.bankLineId},${c.valueDate},`)).toBe(true));
    b.view.candidates.forEach((c, i) => expect(lines[i + 1].includes(",Chosen,")).toBe(c.chosen));
    const [rec] = await rows(sql`select actor_user_id, entity_type, entity_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec).toMatchObject({ actor_user_id: fin.userId, entity_type: "settlement_batch", entity_id: "B-1125-SGD" });
    expect(rec.details).toMatchObject({ format: "csv", scope: "batch_credits", batchId: "B-1125-SGD", counts: { rows: b.view.candidates.length }, sha256: r.sha256 });
  });
  it("another merchant, an out-of-scope member and an unknown batch get Not found; Operations is refused; the route needs a session", async () => {
    const { batchCreditsCsv } = await import("../../src/server/batch-credits-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/batch-credits/[id]/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    await refused(batchCreditsCsv(await ctx("finance@dunehaven-demo.example", "ae"), "B-1125-SGD"), "ACCESS_404");
    await refused(batchCreditsCsv({ ...fin, entityScope: ["ENT-US-02"] }, "B-1125-SGD"), "ACCESS_404");
    await refused(batchCreditsCsv(fin, "B-NOPE"), "ACCESS_404");
    await refused(batchCreditsCsv(await ctx("ops@straits-demo.example", "sg"), "B-1125-SGD"), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/batch-credits/B-1125-SGD"), { params: Promise.resolve({ id: "B-1125-SGD" }) });
    expect([401, 403]).toContain(res.status);
  });
});
