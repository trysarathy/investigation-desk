/**
 * v4 M3b B160 against PostgreSQL 16: payment page > "Audit history" "Export CSV" (same seed as merchant-ui.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { addExceptionNote, paymentContext } from "../../src/server/merchant-ui";
import { PAYMENT_AUDIT_CSV_HEADER } from "../../src/lib/clearline/merchant/payment-audit-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pa-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const ORDER = "BK-24823"; // the seed's part payment (case 1), exception EX-BK-24823

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await addExceptionNote(ops, "EX-BK-24823", { kind: "note", body: "=HYPERLINK(\"x\") customer emailed" }, key());
  await addExceptionNote(ops, "EX-BK-24823", { kind: "evidence", body: "Balance payment link issued (fictional).", reference: "BL-24823" }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Payment audit history Export CSV (B160)", () => {
  it("holds the payment page's audit rows in its order, and is audited", async () => {
    const { paymentAuditCsv } = await import("../../src/server/payment-audit-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const c = await paymentContext(fin, ORDER);
    expect(c.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["merchant_exception_noted", "merchant_exception_evidence_attached"]));
    const r = await paymentAuditCsv(fin, ORDER);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PAYMENT_AUDIT_CSV_HEADER.join(","));
    expect(r.rows).toBe(c.audit.length);
    expect(lines.slice(1).map((l) => l.split(",")[1])).toEqual(c.audit.map((a) => String(a.seq)));
    expect(lines.slice(1).every((l) => l.startsWith(`${ORDER},`))).toBe(true);
    expect(r.body).not.toMatch(/,=HYPERLINK/); // a person's words never run as a formula
    expect(r.fileName).toMatch(/^clearline-payment-audit-.+-BK-24823\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "payment_audit", orderId: ORDER, entityId: c.entityId, counts: { rows: c.audit.length }, sha256: r.sha256 });
    // the export's own audit row is on the organisation, so the payment's history (and a second file) does not change
    expect((await paymentAuditCsv(fin, ORDER)).sha256).toBe(r.sha256);
  });
  it("another merchant, an out-of-scope member and an unknown payment get Not found; Operations is refused; the route needs a session", async () => {
    const { paymentAuditCsv } = await import("../../src/server/payment-audit-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/payment-audit/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    expect(await status(paymentAuditCsv(await ctx("finance@dunehaven-demo.example", "ae"), ORDER))).toBe(404);
    expect(await status(paymentAuditCsv({ ...fin, entityScope: ["ENT-US-02"] }, ORDER))).toBe(404);
    expect(await status(paymentAuditCsv(fin, "NO-SUCH-PAYMENT"))).toBe(404);
    expect(await status(paymentAuditCsv(await ctx("ops@straits-demo.example", "sg"), ORDER))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/payment-audit?order=${ORDER}`));
    expect([401, 403]).toContain(res.status);
  });
});
