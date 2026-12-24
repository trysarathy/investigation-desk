/**
 * v4 M3b B162 against PostgreSQL 16: payment allocations page > "Invoices covered (approved)" "Export CSV" (same set-up
 * as split-payments.test.ts: one fictional payment of SGD 3,000.50 split over three invoices). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { decideMerchantApproval } from "../../src/server/merchant-ui";
import { paymentAllocations, saveAllocationDraft, submitAllocations } from "../../src/server/allocations";
import { USDT_TRON } from "../../src/lib/clearline/merchant/config";
import { PAYMENT_ALLOCATIONS_CSV_HEADER } from "../../src/lib/clearline/merchant/payment-allocations-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pa-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG = "sg"): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const ENT = "ENT-SG-01", PAY = "PP-ACME-CSV-1";

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const [id, minor] of [["INV-ACME-C1", 100_000n], ["INV-ACME-C2", 125_000n], ["INV-ACME-C3", 75_050n]] as const) {
    await ownerDb().execute(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values (${seed.orgs.sg}, ${id}, ${ENT}, ${minor}, 'SGD', 'open', '2026-11-20T02:00:00Z')`);
  }
  await ownerDb().execute(sql`insert into merchant_quotes (org_id, quote_id, order_id, network, token_contract, deposit_address, quoted_base_units, rate, rate_source, rate_at, created_at, expires_at)
    values (${seed.orgs.sg}, 'Q-PA-CSV', 'INV-ACME-C1', 'tron', ${USDT_TRON}, 'TPaCsvFictionalAddress1', ${300_050n * 7_407n}, '1.35', 'fictional', '2026-11-20T03:00:00Z', '2026-11-20T03:00:00Z', '2026-11-20T03:30:00Z')`);
  await ownerDb().execute(sql`insert into provider_payment_records (org_id, provider_payment_id, quote_id, status_claim, credited_minor, credited_currency, record)
    values (${seed.orgs.sg}, ${PAY}, 'Q-PA-CSV', 'paid', 300050, 'SGD', '{"fictional": true}'::jsonb)`);
  const ops = await ctx("ops@straits-demo.example");
  const v = await paymentAllocations(ops, PAY);
  await saveAllocationDraft(ops, PAY, { ruleId: "M4.split.sum", allocations: v.suggestion!.allocations.map((a) => ({ orderId: a.orderId, amount: (Number(a.amountMinor) / 100).toFixed(2) })) }, key());
  await submitAllocations(ops, PAY, key());
  const p = await paymentAllocations(ops, PAY);
  await decideMerchantApproval(await ctx("approver@straits-demo.example"), p.pendingRequest!.id, { decision: "approve", reason: "=SUM(1) remittance advice lists these invoices (fictional).", payloadSha256: p.pendingRequest!.payloadSha256 }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Payment allocations Export CSV (B162)", () => {
  it("holds the page's approved allocations in its order with exact amounts, and is audited", async () => {
    const { paymentAllocationsCsv } = await import("../../src/server/payment-allocations-csv");
    const fin = await ctx("finance@straits-demo.example");
    const a = await paymentAllocations(fin, PAY);
    expect(a.approved).toHaveLength(3);
    const r = await paymentAllocationsCsv(fin, PAY);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PAYMENT_ALLOCATIONS_CSV_HEADER.join(","));
    expect(r.allocations).toBe(3);
    expect(lines.slice(1).map((l) => l.split(",").slice(0, 4).join(","))).toEqual(a.approved.map((x) => `${PAY},${x.orderId},SGD,${(Number(x.amountMinor) / 100).toFixed(2)}`));
    expect(lines.slice(1).map((l) => l.split(",")[3]).sort()).toEqual(["1000.00", "1250.00", "750.50"]);
    expect(lines[1]).toContain(",M4.split.sum,");
    expect(lines[1]).toMatch(/,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z,/);
    expect(lines[1]).toContain(",\"'=SUM(1) remittance"); // the reason can never run as a formula
    expect(r.fileName).toMatch(/^clearline-payment-allocations-.+-PP-ACME-CSV-1\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "payment_allocations", paymentId: PAY, entityId: ENT, counts: { allocations: 3 }, sha256: r.sha256 });
    expect((await paymentAllocationsCsv(fin, PAY)).sha256).toBe(r.sha256); // the export's own audit row does not change the file
  });
  it("another merchant, an out-of-scope member and an unknown payment get Not found; Operations is refused; the route needs a session", async () => {
    const { paymentAllocationsCsv } = await import("../../src/server/payment-allocations-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/payment-allocations/route");
    const fin = await ctx("finance@straits-demo.example");
    expect(await status(paymentAllocationsCsv(await ctx("finance@dunehaven-demo.example", "ae"), PAY))).toBe(404);
    expect(await status(paymentAllocationsCsv({ ...fin, entityScope: ["ENT-US-02"] }, PAY))).toBe(404);
    expect(await status(paymentAllocationsCsv(fin, "PP-NO-SUCH"))).toBe(404);
    expect(await status(paymentAllocationsCsv(await ctx("ops@straits-demo.example"), PAY))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/payment-allocations?payment=${PAY}`));
    expect([401, 403]).toContain(res.status);
  });
});
