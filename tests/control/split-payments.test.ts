/**
 * feat/split-payments against PostgreSQL 16: allocations through the existing maker-checker (approval_requests kind
 * 'merchant_allocation'). One payment → 3 invoices; 2 payments → 1 invoice; over-allocation refused; a remainder
 * outside tolerance flagged; the maker cannot approve their own allocation (service AND database). Fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { decideMerchantApproval, listMerchantApprovals } from "../../src/server/merchant-ui";
import { invoiceAllocations, paymentAllocations, saveAllocationDraft, submitAllocations } from "../../src/server/allocations";
import { USDT_TRON } from "../../src/lib/clearline/merchant/config";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `sp-key-${++n}-${Date.now()}`;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const ENT = "ENT-SG-01";

async function refused(p: Promise<unknown>, code: string | RegExp) {
  try { await p; } catch (e) {
    if (e instanceof RequestRefused) { expect(e.code).toMatch(code); return; }
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toMatch(code); return; }
    throw e;
  }
  throw new Error(`expected refusal ${code}`);
}
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}

/** A fictional invoice, and (optionally) a quote and a provider payment record that names it and credits `credited`. */
async function addInvoice(orderId: string, amountMinor: bigint, issuedAt = "2026-11-20T02:00:00Z") {
  await ownerDb().execute(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values (${seed.orgs.sg}, ${orderId}, ${ENT}, ${amountMinor}, 'SGD', 'open', ${issuedAt})`);
}
async function addPayment(paymentId: string, orderId: string, creditedMinor: bigint) {
  const q = `Q-${paymentId}`;
  await ownerDb().execute(sql`insert into merchant_quotes (org_id, quote_id, order_id, network, token_contract, deposit_address, quoted_base_units, rate, rate_source, rate_at, created_at, expires_at)
    values (${seed.orgs.sg}, ${q}, ${orderId}, 'tron', ${USDT_TRON}, ${`TSplitFictional${paymentId.replace(/[^A-Za-z0-9]/g, "")}`}, ${creditedMinor * 7_407n}, '1.35', 'fictional', '2026-11-20T03:00:00Z', '2026-11-20T03:00:00Z', '2026-11-20T03:30:00Z')`);
  await ownerDb().execute(sql`insert into provider_payment_records (org_id, provider_payment_id, quote_id, status_claim, credited_minor, credited_currency, record)
    values (${seed.orgs.sg}, ${paymentId}, ${q}, 'paid', ${creditedMinor}, 'SGD', '{"fictional": true}'::jsonb)`);
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  // one payment of SGD 3,000.50 for three ACME invoices; two payments for one GLOBEX invoice of SGD 5,000.00
  await addInvoice("INV-ACME-1001", 100_000n); await addInvoice("INV-ACME-1002", 125_000n); await addInvoice("INV-ACME-1003", 75_050n);
  await addPayment("PP-ACME-1", "INV-ACME-1001", 300_050n);
  await addInvoice("INV-GLOBEX-2001", 500_000n);
  await addPayment("PP-GLOBEX-1", "INV-GLOBEX-2001", 300_000n); await addPayment("PP-GLOBEX-2", "INV-GLOBEX-2001", 199_000n);
  await addInvoice("INV-INITECH-3001", 100_000n); await addInvoice("INV-INITECH-3002", 100_000n);
  await addPayment("PP-INITECH-1", "INV-INITECH-3001", 300_000n);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

const approveCurrent = async (paymentId: string, reason = "Remittance advice lists these invoices.") => {
  const v = await paymentAllocations(await ctx("ops@straits-demo.example"), paymentId);
  return decideMerchantApproval(await ctx("approver@straits-demo.example"), v.pendingRequest!.id, { decision: "approve", reason, payloadSha256: v.pendingRequest!.payloadSha256 }, key());
};

describe("one payment → 3 invoices", () => {
  it("suggests M4.split.sum; nothing is allocated until a different approver approves with a reason", async () => {
    const ops = await ctx("ops@straits-demo.example");
    const v = await paymentAllocations(ops, "PP-ACME-1");
    expect(v.approved).toEqual([]);
    expect(v.suggestion).toMatchObject({ ruleId: "M4.split.sum", allocations: [{ orderId: "INV-ACME-1001", amountMinor: "100000" }, { orderId: "INV-ACME-1002", amountMinor: "125000" }, { orderId: "INV-ACME-1003", amountMinor: "75050" }] });
    expect(await rows(sql`select 1 from payment_allocations where org_id = ${seed.orgs.sg}`)).toHaveLength(0); // the suggestion stores nothing

    const draft = await saveAllocationDraft(ops, "PP-ACME-1", { ruleId: "M4.split.sum", allocations: v.suggestion!.allocations.map((a) => ({ orderId: a.orderId, amount: (Number(a.amountMinor) / 100).toFixed(2) })) }, key());
    expect(draft.body.explanation).toContain("INV-ACME-1001 (SGD 1,000.00), INV-ACME-1002 (SGD 1,250.00), INV-ACME-1003 (SGD 750.50)");
    expect(draft.body.explanation).toContain("Rule M4.split.sum");
    const sub = await submitAllocations(ops, "PP-ACME-1", key());
    expect(sub.body.version).toBe(1);
    expect((await invoiceAllocations(ops, "INV-ACME-1002")).state).toMatchObject({ paid: "SGD 0.00", status: "open" });

    // it waits in the existing approvals queue
    const list = await listMerchantApprovals(await ctx("approver@straits-demo.example"));
    expect(list.requests.find((r) => r.subjectId === "PP-ACME-1")).toMatchObject({ kind: "merchant_allocation", status: "pending", version: 1 });

    await approveCurrent("PP-ACME-1");
    const after = await paymentAllocations(ops, "PP-ACME-1");
    expect(after.approved.map((a) => [a.orderId, a.amount, a.decisionReason])).toEqual([
      ["INV-ACME-1001", "SGD 1,000.00", "Remittance advice lists these invoices."], ["INV-ACME-1002", "SGD 1,250.00", "Remittance advice lists these invoices."], ["INV-ACME-1003", "SGD 750.50", "Remittance advice lists these invoices."]]);
    expect(after.remainder).toMatchObject({ allocated: "SGD 3,000.50", remaining: "SGD 0.00", difference: null });
    expect(after.explanation).toContain("covers 3 invoices");
    for (const id of ["INV-ACME-1001", "INV-ACME-1002", "INV-ACME-1003"]) expect((await invoiceAllocations(ops, id)).state).toMatchObject({ status: "paid", remaining: "SGD 0.00" });
    const [r] = await rows(sql`select count(*)::int as c from payment_allocations where org_id = ${seed.orgs.sg} and provider_payment_id = 'PP-ACME-1' and status = 'approved' and approved_by <> created_by`);
    expect(r.c).toBe(3);
  });
});

describe("2 payments → 1 invoice", () => {
  it("sums approved allocations; the invoice is paid when they reach its amount within tolerance", async () => {
    const ops = await ctx("ops@straits-demo.example");
    await saveAllocationDraft(ops, "PP-GLOBEX-1", { allocations: [{ orderId: "INV-GLOBEX-2001", amount: "3000.00" }] }, key());
    await submitAllocations(ops, "PP-GLOBEX-1", key());
    await approveCurrent("PP-GLOBEX-1");
    const half = await invoiceAllocations(ops, "INV-GLOBEX-2001");
    expect(half.state).toMatchObject({ paid: "SGD 3,000.00", remaining: "SGD 2,000.00", status: "part_paid", difference: { type: "partial_remainder", amount: "SGD 2,000.00" } });

    await saveAllocationDraft(ops, "PP-GLOBEX-2", { allocations: [{ orderId: "INV-GLOBEX-2001", amount: "1990.00" }] }, key());
    await submitAllocations(ops, "PP-GLOBEX-2", key());
    await approveCurrent("PP-GLOBEX-2");
    const full = await invoiceAllocations(ops, "INV-GLOBEX-2001");
    // SGD 10.00 short is inside the band (0.5% of 5,000.00 = SGD 25.00): paid
    expect(full.state).toMatchObject({ paid: "SGD 4,990.00", remaining: "SGD 10.00", status: "paid", difference: null });
    expect(full.approved.map((a) => a.paymentId)).toEqual(["PP-GLOBEX-1", "PP-GLOBEX-2"]);
  });
});

describe("over-allocation and remainder", () => {
  it("refuses an allocation beyond the payment or beyond an invoice (counting other payments)", async () => {
    const ops = await ctx("ops@straits-demo.example");
    await refused(saveAllocationDraft(ops, "PP-INITECH-1", { allocations: [{ orderId: "INV-INITECH-3001", amount: "1000.00" }, { orderId: "INV-INITECH-3002", amount: "1000.00" }, { orderId: "INV-ACME-1001", amount: "1000.00" }] }, key()), "OVER_ALLOCATED_INVOICE");
    await refused(saveAllocationDraft(ops, "PP-INITECH-1", { allocations: [{ orderId: "INV-INITECH-3001", amount: "1500.00" }] }, key()), "OVER_ALLOCATED_INVOICE");
    await refused(saveAllocationDraft(ops, "PP-GLOBEX-1", { allocations: [{ orderId: "INV-GLOBEX-2001", amount: "3000.00" }, { orderId: "INV-INITECH-3001", amount: "100.00" }] }, key()), "OVER_ALLOCATED_PAYMENT");
    await refused(saveAllocationDraft(ops, "PP-INITECH-1", { allocations: [{ orderId: "INV-INITECH-3001", amount: "10.001" }] }, key()), "INVALID_AMOUNT");
    expect(await rows(sql`select 1 from payment_allocations where org_id = ${seed.orgs.sg} and provider_payment_id = 'PP-INITECH-1'`)).toHaveLength(0);
  });
  it("flags a payment remainder outside tolerance as a partial remainder", async () => {
    const ops = await ctx("ops@straits-demo.example");
    await saveAllocationDraft(ops, "PP-INITECH-1", { allocations: [{ orderId: "INV-INITECH-3001", amount: "1000.00" }, { orderId: "INV-INITECH-3002", amount: "1000.00" }] }, key());
    await submitAllocations(ops, "PP-INITECH-1", key());
    await approveCurrent("PP-INITECH-1", "Customer confirmed; the rest is unapplied cash.");
    const v = await paymentAllocations(ops, "PP-INITECH-1");
    expect(v.remainder).toMatchObject({ allocated: "SGD 2,000.00", remaining: "SGD 1,000.00", difference: { type: "partial_remainder", amount: "SGD 1,000.00" } });
  });
});

describe("maker-checker", () => {
  it("the maker cannot approve their own allocation: the service and the database refuse", async () => {
    const ops = await ctx("ops@straits-demo.example");
    await addInvoice("INV-HOOLI-4001", 50_000n); await addPayment("PP-HOOLI-1", "INV-HOOLI-4001", 50_000n);
    await saveAllocationDraft(ops, "PP-HOOLI-1", { allocations: [{ orderId: "INV-HOOLI-4001", amount: "500.00" }] }, key());
    const sub = await submitAllocations(ops, "PP-HOOLI-1", key());
    // a maker has no approver role: refused by the service
    await refused(decideMerchantApproval(ops, sub.body.requestId, { decision: "approve", reason: "self approval", payloadSha256: sub.body.payloadSha256 }, key()), "ACCESS_403");
    // and the database refuses a decision by the requester
    await dbRefuses(withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) => tx.execute(sql`insert into approval_decisions (org_id, request_id, decided_by, decision, reason, payload_sha256) values (${ops.orgId}, ${sub.body.requestId}, ${ops.userId}, 'approve', 'self', ${sub.body.payloadSha256})`)), /requester cannot decide|not an active approver/);
    // nor can the maker mark the rows approved directly (row check and guard trigger)
    await dbRefuses(withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) => tx.execute(sql`update payment_allocations set status = 'approved', approved_by = ${ops.userId}, approved_at = now() where org_id = ${ops.orgId} and provider_payment_id = 'PP-HOOLI-1'`)), /not_maker|MAKER_CHECKER/);
    // an approver who did not make it can; a reason is required
    const appr = await ctx("approver@straits-demo.example");
    await expect(decideMerchantApproval(appr, sub.body.requestId, { decision: "approve", reason: "", payloadSha256: sub.body.payloadSha256 }, key())).rejects.toThrow();
    await refused(decideMerchantApproval(appr, sub.body.requestId, { decision: "approve", reason: "Checked", payloadSha256: "0".repeat(64) }, key()), "VERSION_MISMATCH");
    const d = await decideMerchantApproval(appr, sub.body.requestId, { decision: "approve", reason: "Checked against the remittance.", payloadSha256: sub.body.payloadSha256 }, key());
    expect(d.body).toMatchObject({ status: "approved" });
    expect((await invoiceAllocations(ops, "INV-HOOLI-4001")).state).toMatchObject({ status: "paid" });
  });
  it("a rejected set allocates nothing; a new draft supersedes a pending request", async () => {
    const ops = await ctx("ops@straits-demo.example");
    await addInvoice("INV-UMBRA-5001", 20_000n); await addPayment("PP-UMBRA-1", "INV-UMBRA-5001", 20_000n);
    await saveAllocationDraft(ops, "PP-UMBRA-1", { allocations: [{ orderId: "INV-UMBRA-5001", amount: "200.00" }] }, key());
    const v1 = await submitAllocations(ops, "PP-UMBRA-1", key());
    await saveAllocationDraft(ops, "PP-UMBRA-1", { allocations: [{ orderId: "INV-UMBRA-5001", amount: "199.00" }] }, key());
    const [req] = await rows(sql`select status from approval_requests where org_id = ${seed.orgs.sg} and id = ${v1.body.requestId}`);
    expect(req.status).toBe("superseded");
    const v2 = await submitAllocations(ops, "PP-UMBRA-1", key());
    await decideMerchantApproval(await ctx("approver@straits-demo.example"), v2.body.requestId, { decision: "reject", reason: "Wrong customer.", payloadSha256: v2.body.payloadSha256 }, key());
    const inv = await invoiceAllocations(ops, "INV-UMBRA-5001");
    expect(inv.priced).toBe(false); // nothing approved or pending
    await dbRefuses(ownerDb().execute(sql`delete from payment_allocations where org_id = ${seed.orgs.sg} and provider_payment_id = 'PP-UMBRA-1'`), /append-only/);
  });
});
