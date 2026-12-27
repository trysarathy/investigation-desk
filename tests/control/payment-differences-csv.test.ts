/**
 * v4 M3b B259 against PostgreSQL 16: payment page > "Differences" "Export CSV" (same seed as payment-audit-csv.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { merchantPaymentDetail, runReconciliation } from "../../src/server/merchant";
import type { StoredExplanation } from "../../src/server/merchant-ui";
import { PAYMENT_DIFFERENCES_CSV_HEADER } from "../../src/lib/clearline/merchant/payment-differences-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pd-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const ORDER = "BK-24823"; // the seed's part payment (case 1): it has differences

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Payment differences Export CSV (B259)", () => {
  it("holds the payment page's current differences in its order, and is audited", async () => {
    const { paymentDifferencesCsv } = await import("../../src/server/payment-differences-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const d = await merchantPaymentDetail(fin, ORDER);
    const shown = (d.explanation as unknown as StoredExplanation).differences;
    expect(shown.length).toBeGreaterThan(0);
    const r = await paymentDifferencesCsv(fin, ORDER);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PAYMENT_DIFFERENCES_CSV_HEADER.join(","));
    expect(r.rows).toBe(shown.length);
    expect(lines.slice(1).map((l) => l.split(",").slice(0, 4))).toEqual(shown.map((x) => [ORDER, x.id, x.type, x.amountMinor]));
    expect(r.fileName).toMatch(/^clearline-payment-differences-.+-BK-24823\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "payment_differences", orderId: ORDER, entityId: (d.invoice as { entityId: string }).entityId, counts: { rows: shown.length }, sha256: r.sha256 });
    // read only: a second file is the same
    expect((await paymentDifferencesCsv(fin, ORDER)).sha256).toBe(r.sha256);
  });
  it("another merchant, an out-of-scope member and an unknown payment get Not found; Operations is refused; the route needs a session", async () => {
    const { paymentDifferencesCsv } = await import("../../src/server/payment-differences-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/payment-differences/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    expect(await status(paymentDifferencesCsv(await ctx("finance@dunehaven-demo.example", "ae"), ORDER))).toBe(404);
    expect(await status(paymentDifferencesCsv({ ...fin, entityScope: ["ENT-US-02"] }, ORDER))).toBe(404);
    expect(await status(paymentDifferencesCsv(fin, "NO-SUCH-PAYMENT"))).toBe(404);
    expect(await status(paymentDifferencesCsv(await ctx("ops@straits-demo.example", "sg"), ORDER))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/payment-differences?order=${ORDER}`));
    expect([401, 403]).toContain(res.status);
  });
});
