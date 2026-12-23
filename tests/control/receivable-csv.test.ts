/**
 * v4 M3b B151 against PostgreSQL 16: Close > "Confirmed but not settled (receivable from the provider)" "Export CSV"
 * (same seed as merchant-ui.test.ts). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { monthEndView } from "../../src/server/merchant-ui";
import { RECEIVABLE_CSV_HEADER } from "../../src/lib/clearline/merchant/receivable-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `rv-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) {
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; }
    if (e instanceof RequestRefused) { expect(e.code).toBe(code); return; }
    throw e;
  }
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

describe("Receivable from the provider Export CSV (B151)", () => {
  it("holds the Close screen's rows for the entity and month, exact amount, and is audited", async () => {
    const { receivableCsv } = await import("../../src/server/receivable-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const v = await monthEndView(fin, "ENT-SG-02", "2026-11", null);
    const r = await receivableCsv(fin, "ENT-SG-02", "2026-11");
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(RECEIVABLE_CSV_HEADER.join(","));
    expect(r.rows).toBe(v.receivableFromProvider.length);
    // the held payment of the seed: 120000 minor units = 1200.00 in the entity's currency
    expect(lines.slice(1)).toEqual([`ENT-SG-02,2026-11,(no settlement batch),${v.currency},1200.00,BK-24871,1,Held by the provider; in no settlement.`]);
    expect(r.fileName).toMatch(/^clearline-receivable-.+-ENT-SG-02-2026-11\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "receivable_from_provider", entityId: "ENT-SG-02", month: "2026-11", counts: { rows: 1 }, sha256: r.sha256 });
  });
  it("another merchant and an out-of-scope member get Not found; a bad month is refused; Operations is refused; the route needs a session", async () => {
    const { receivableCsv } = await import("../../src/server/receivable-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/receivable/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    await refused(receivableCsv(await ctx("finance@dunehaven-demo.example", "ae"), "ENT-SG-02", "2026-11"), "ACCESS_404");
    await refused(receivableCsv({ ...fin, entityScope: ["ENT-US-02"] }, "ENT-SG-02", "2026-11"), "ACCESS_404");
    await refused(receivableCsv(fin, "ENT-SG-02", "11-2026"), "BAD_MONTH");
    await refused(receivableCsv(await ctx("ops@straits-demo.example", "sg"), "ENT-SG-02", "2026-11"), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/receivable?entity=ENT-SG-02&month=2026-11"));
    expect([401, 403]).toContain(res.status);
  });
});
