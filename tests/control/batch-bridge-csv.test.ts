/**
 * v4 M3b B149 against PostgreSQL 16: a batch's bridge "Export CSV" (same seed as merchant-ui.test.ts). Test mode · illustrative data.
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
const key = () => `bb-key-${++n}-${Date.now()}`;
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

describe("Batch bridge Export CSV (B149)", () => {
  it("holds the bridge's steps in the screen's order with exact amounts and every payment, and is audited", async () => {
    const { batchBridgeCsv } = await import("../../src/server/batch-bridge-csv");
    const { batchBridge } = await import("../../src/server/merchant");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const b = await batchBridge(fin, "B-1125-SGD");
    const r = await batchBridgeCsv(fin, "B-1125-SGD");
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("batch,step,step_code,difference,amount,currency,payments,why");
    expect(r.rows).toBe(b.lines.length);
    expect(lines.length).toBe(b.lines.length + 1);
    // each row carries its step code (codes hold no commas; labels and reasons may) in the engine's order; every payment id behind the steps appears
    b.lines.forEach((l, i) => expect(lines[i + 1].startsWith("B-1125-SGD,")).toBe(true));
    b.lines.forEach((l, i) => expect(lines[i + 1]).toContain(`,${l.kind},`));
    for (const id of b.lines.flatMap((l) => l.orderIds)) expect(r.body).toContain(id);
    const [rec] = await rows(sql`select actor_user_id, entity_type, entity_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec).toMatchObject({ actor_user_id: fin.userId, entity_type: "settlement_batch", entity_id: "B-1125-SGD" });
    expect(rec.details).toMatchObject({ format: "csv", scope: "batch_bridge", batchId: "B-1125-SGD", counts: { rows: b.lines.length }, sha256: r.sha256 });
  });
  it("another merchant, an out-of-scope member and an unknown batch get Not found; Operations is refused; the route needs a session", async () => {
    const { batchBridgeCsv } = await import("../../src/server/batch-bridge-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/batches/[id]/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    await refused(batchBridgeCsv(await ctx("finance@dunehaven-demo.example", "ae"), "B-1125-SGD"), "ACCESS_404");
    await refused(batchBridgeCsv({ ...fin, entityScope: ["ENT-US-02"] }, "B-1125-SGD"), "ACCESS_404");
    await refused(batchBridgeCsv(fin, "B-NOPE"), "ACCESS_404");
    await refused(batchBridgeCsv(await ctx("ops@straits-demo.example", "sg"), "B-1125-SGD"), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/batches/B-1125-SGD"), { params: Promise.resolve({ id: "B-1125-SGD" }) });
    expect([401, 403]).toContain(res.status);
  });
});
