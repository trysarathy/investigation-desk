/**
 * v4 P3 against PostgreSQL 16: a payment to the company's own wallet that no provider record claims is matched to an
 * invoice by two people, at a recorded rate or one the maker states. Refused while the chain does not show it as final,
 * when a provider record claims it, or when a closed match uses it. Fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { runReconciliation, updateMerchantPolicy } from "../../src/server/merchant";
import { decideMerchantApproval } from "../../src/server/merchant-ui";
import { invoiceAllocations, paymentAllocations, saveAllocationDraft, submitAllocations } from "../../src/server/allocations";
import { reconciliationApprovals } from "../../src/server/exports";
import { journalEntries } from "../../src/server/journal";
import { invoicesList } from "../../src/server/invoices";
import { reconciliationWorkbench } from "../../src/server/workbench";
import { receiptId } from "../../src/lib/clearline/merchant/receipt";
import { USDT, depositAddress, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

const ENT = "ENT-SG-01", WALLET = "TFictionaLTreasuryNotARea111111111", AT = "2026-11-24T02:05:00.000Z";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext, approver: TenantContext, n = 0;
const key = () => `rc-key-${++n}-${Date.now()}`;
const ctx = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const own = (q: ReturnType<typeof sql>) => ownerDb().execute(q);
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (e instanceof RequestRefused) return e.code; if (e instanceof AccessDenied) return `ACCESS_${e.status}`; const x = e as Error & { cause?: Error }; return `${x.message} ${x.cause?.message ?? ""}`; } return "allowed"; };
const pick = (tag: string) => async () => (await reconciliationWorkbench(ops)).payments.find((p) => p.txHash.includes(tag));

/** A transfer from a customer straight to the company's own listed wallet: no quote, no link, no provider record. */
async function receive(tag: string, amount: string, at = AT, to = WALLET, contract?: string): Promise<string> {
  const made = transfer(USDT, tag, to, walletAddress("tron", `FICT_CUST_${tag}`), amount, at, 9_200_000 + ++n), x = contract ? { ...made, tokenContract: contract } : made;
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, ENT, { transfers: [x] }, { chainSource: "seed_fictional" }));
  await own(sql`update chain_transfers set entity_id = ${ENT} where org_id = ${seed.orgs.sg} and tx_hash = ${x.txHash}`);
  return receiptId(x);
}
const invoice = (id: string, minor: bigint, cur = "SGD") => own(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values (${seed.orgs.sg}, ${id}, ${ENT}, ${minor}, ${cur}, 'open', '2026-11-20T02:00:00Z')`);
const final = (id: string, yes: boolean) => own(sql`update chain_transfers set finalised = ${yes} where org_id = ${seed.orgs.sg} and tx_hash = ${id.split(":")[2]}`);
const submit = async (id: string, orderId: string, amount: string, rate?: { currency: string; rate: string; source: string }) => {
  await saveAllocationDraft(ops, id, { allocations: [{ orderId, amount }], ...(rate ? { rate } : {}) }, key());
  return (await submitAllocations(ops, id, key())).body;
};
const decide = (r: { requestId: string; payloadSha256: string }, who = approver, decision: "approve" | "reject" = "approve") =>
  decideMerchantApproval(who, r.requestId, { decision, reason: "The customer's email names this transfer.", payloadSha256: r.payloadSha256 }, key());

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  ops = await ctx("ops@straits-demo.example"); approver = await ctx("approver@straits-demo.example");
  await own(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${ENT}, 'tron', ${WALLET}, 'Fictional treasury')`);
  // the seed records USDT/SGD 1.35 (Fictional Rate Desk) a few minutes before AT, and nothing near 10 Nov
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("a payment to the company's own wallet with no provider record", () => {
  it("is valued at the recorded rate, suggested, and matched only when a second person approves", async () => {
    const id = await receive("RCPT-A", "1111"); await invoice("INV-RC-1", 149_985n);
    const p = (await pick("RCPT-A")())!;
    expect(p).toMatchObject({ receipt: true, paymentId: id, creditedMinor: "149985", currency: "SGD" });
    const s = (await reconciliationWorkbench(ops)).suggestions.find((x) => x.key === p.key);
    expect(s).toMatchObject({ orderId: "INV-RC-1", type: "one_to_one", differenceMinor: "0" });

    const r = await submit(id, "INV-RC-1", "1499.85");
    expect(r.payload).toMatchObject({ paymentAmountMinor: "149985", receipt: { rate: "1.3500", source: "Fictional Rate Desk", token: "USDT", baseUnits: "1111000000" } });
    expect(r.payload.explanation).toContain("Valued at 1.3500 SGD per USDT (recorded rate, Fictional Rate Desk, 2026-11-24 02:00 UTC)");
    expect((await invoiceAllocations(ops, "INV-RC-1")).state).toMatchObject({ status: "open" });
    expect(await code(decide(r, ops))).toMatch(/ACCESS_403|MAKER_CANNOT_APPROVE/);
    await decide(r);
    expect((await invoiceAllocations(ops, "INV-RC-1")).state).toMatchObject({ status: "paid", remaining: "SGD 0.00" });
    const w = await reconciliationWorkbench(ops);
    expect(w.payments.some((x) => x.key === p.key)).toBe(false);
    expect(w.invoices.some((x) => x.orderId === "INV-RC-1")).toBe(false);
  });

  it("stops counting when the chain takes the transfer back, and counts again when it is final again", async () => {
    const id = receiptId({ network: "tron", txHash: ((await own(sql`select receipt_tx_hash h from payment_allocations where order_id = 'INV-RC-1' and status = 'approved'`)).rows[0] as { h: string }).h, logIndex: 0 });
    const paid = async () => [(await invoiceAllocations(ops, "INV-RC-1")).state?.status ?? "open", (await invoicesList(ops)).find((i) => i.orderId === "INV-RC-1")!.openMinor, (await reconciliationWorkbench(ops)).invoices.some((i) => i.orderId === "INV-RC-1")];
    const before = await paid();
    await final(id, false);
    expect(await paid()).toEqual(["open", "149985", true]);
    await final(id, true);
    expect(await paid()).toEqual(before);
  });

  it("without a recorded rate asks for one, never assumes one dollar, and shows the approver the stated rate", async () => {
    const id = await receive("RCPT-B", "500", "2026-11-10T02:00:00.000Z"); await invoice("INV-RC-2", 67_000n); await invoice("INV-RC-USD", 50_000n, "USD");
    expect(await pick("RCPT-B")()).toMatchObject({ receipt: true, creditedMinor: null, currency: null });
    const v = await paymentAllocations(ops, id, ["INV-RC-USD"]);
    expect(v.receipt).toMatchObject({ rate: null, amount: "500.00 USDT" });
    expect(v.payment.currency).toBe("USD");
    expect(await code(saveAllocationDraft(ops, id, { allocations: [{ orderId: "INV-RC-USD", amount: "500.00" }] }, key()))).toBe("RATE_NEEDED");
    expect(await code(saveAllocationDraft(ops, id, { allocations: [{ orderId: "INV-RC-2", amount: "670.00" }], rate: { currency: "USD", rate: "0.9998", source: "Fictional exchange close" } }, key()))).toBe("CURRENCY_MISMATCH");
    const r = await submit(id, "INV-RC-USD", "499.90", { currency: "USD", rate: "0.9998", source: "Fictional exchange close" });
    expect(r.payload.paymentAmountMinor).toBe("49990");
    expect(r.payload.explanation).toContain("rate stated by the person who prepared this, source: Fictional exchange close");
    await decide(r);
    expect((await invoiceAllocations(ops, "INV-RC-USD")).state).toMatchObject({ paid: "USD 499.90", status: "paid" });
    expect((await own(sql`select 1 from fx_rates where source like '%Fictional exchange close%'`)).rows).toHaveLength(0); // the stated rate changes nothing else
  });

  it("is refused while not final, or once a provider record claims it, in the service and in the database", async () => {
    await invoice("INV-RC-3", 1_350n);
    await own(sql`insert into merchant_quotes (org_id, quote_id, order_id, network, token_contract, deposit_address, quoted_base_units, rate, rate_source, rate_at, created_at, expires_at)
      values (${seed.orgs.sg}, 'Q-RC-3', 'INV-RC-3', 'tron', ${USDT.contract}, 'TRc3Fictional', 10000000, '1.35', 'fictional', ${AT}, ${AT}, '2026-11-25T03:30:00Z')`);
    const id = await receive("RCPT-C", "10", AT, "TRc3Fictional");
    const r = await submit(id, "INV-RC-3", "13.50");
    await final(id, false);
    expect(await code(decide(r))).toBe("RECEIPT_BLOCKED");
    expect(await code(saveAllocationDraft(ops, id, { allocations: [{ orderId: "INV-RC-3", amount: "13.50" }] }, key()))).toBe("RECEIPT_BLOCKED");
    const tx = id.split(":")[2];
    expect(await code(withTenant({ userId: ops.userId, orgId: ops.orgId }, (t) => t.execute(sql`insert into payment_allocations (org_id, entity_id, provider_payment_id, order_id, amount_minor, currency, rule_id, explanation, created_by, receipt_network, receipt_tx_hash, receipt_log_index, value_rate, value_rate_source, value_rate_at)
      values (${ops.orgId}, ${ENT}, ${id}, 'INV-RC-2', 1, 'SGD', 'M4.split.manual', 'direct write', ${ops.userId}, 'tron', ${tx}, 0, 1.34, 'nobody', now())`)))).toMatch(/RECEIPT_NOT_FINAL/);
    await final(id, true);
    await own(sql`insert into provider_payment_records (org_id, provider_payment_id, quote_id, status_claim, credited_minor, credited_currency, record) values (${seed.orgs.sg}, 'PP-RC-3', 'Q-RC-3', 'paid', 1350, 'SGD', '{"ref": {"quoteId": "Q-RC-3"}, "executedRate": "1.35"}'::jsonb)`);
    expect(await code(decide(r))).toBe("RECEIPT_BLOCKED");
    expect(await code(decide(r, approver, "reject"))).toBe("allowed"); // a blocked proposal can still be turned down
    expect(await pick("RCPT-C")()).toMatchObject({ receipt: false, paymentId: null });
  });

  it("is never the company's own transfer, an unlisted token, another company's, or outside a member's entities", async () => {
    const back = transfer(USDT, "RCPT-OWN", walletAddress("tron", "FICT_ELSEWHERE"), WALLET, "5", AT, 9_300_000);
    await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, ENT, { transfers: [back] }, { chainSource: "seed_fictional" }));
    expect(await pick("RCPT-OWN")()).toBeUndefined();
    const id = await receive("RCPT-D", "7"); await invoice("INV-RC-4", 945n);
    expect(await code(paymentAllocations({ ...ops, entityScope: ["ENT-SG-02"] }, id))).toBe("ACCESS_404");
    const other = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "x", email: "x" }, MERCHANT_SEED_ORGS.sg.slug);
    expect(await code(paymentAllocations({ ...other, orgId: "00000000-0000-4000-8000-000000000000" }, id))).toMatch(/ACCESS_40/);
    const fake = await receive("RCPT-FAKE", "7", AT, WALLET, "TFictionalLookAlike");
    expect(await code(saveAllocationDraft(ops, fake, { allocations: [{ orderId: "INV-RC-4", amount: "9.45" }] }, key()))).toBe("ACCESS_404");
    expect(await pick("RCPT-FAKE")()).toMatchObject({ receipt: false, paymentId: null, symbol: "Unlisted token" });
  });

  describe("and its journal entry", () => {
    const entry = async (id: string) => (await journalEntries(ops)).find((j) => j.id === `JP-RCPT-${id.split(":").slice(1).join("-")}`);
    const lines = async (id: string) => (await entry(id))?.lines.map((l) => `${l.side} ${l.account} ${l.amountMinor}${l.orderId ? ` ${l.orderId}` : ""}`);
    const approved = async (id: string) => { const j = (await entry(id))!; return withTenant({ userId: ops.userId, orgId: ops.orgId }, async (tx) => (await reconciliationApprovals(tx, ops, ENT, [{ id: j.id, orderIds: ["INV-RC-J1"] }]))({ id: j.id, orderIds: ["INV-RC-J1"] }), { read: true }); };
    let id = "";

    it("is proposed on approval, balanced, dated by block time in the company's zone, and never posted", async () => {
      id = await receive("RCPT-J", "100", "2026-11-24T02:06:00.000Z"); await invoice("INV-RC-J1", 13_500n); await invoice("INV-RC-J2", 5_000n);
      const r = await submit(id, "INV-RC-J1", "135.00");
      expect(await entry(id)).toBeUndefined();
      await decide(r);
      expect(await entry(id)).toMatchObject({ status: "proposed", currency: "SGD", date: "2026-11-24", entityId: ENT });
      expect(await lines(id)).toEqual(["debit own_wallet_clearing 13500", "credit accounts_receivable 13500 INV-RC-J1"]);
      expect(await approved(id)).toEqual({ approved: true });
      expect((await own(sql`select posting_rule_status s from merchant_journal_proposals where id like 'JP-RCPT-%' group by 1`)).rows).toEqual([{ s: "pending_sign_off" }]);
      expect((await own(sql`select 1 from ledger_postings`)).rows).toHaveLength(0);
    });

    it("stays through a run, follows a newer match, and books only the matched part", async () => {
      await runReconciliation(ops, ENT, key());
      expect(await lines(id)).toEqual(["debit own_wallet_clearing 13500", "credit accounts_receivable 13500 INV-RC-J1"]);
      await decide(await submit(id, "INV-RC-J2", "50.00"));
      expect(await lines(id)).toEqual(["debit own_wallet_clearing 5000", "credit accounts_receivable 5000 INV-RC-J2"]);
      expect((await entry(id))!.memo).toContain("SGD 85.00 of it is not matched to any invoice and is not booked");
    });

    it("goes when the chain takes the transfer back, and comes back with it", async () => {
      await final(id, false);
      expect(await approved(id)).toMatchObject({ approved: false });
      await runReconciliation(ops, ENT, key());
      expect(await entry(id)).toBeUndefined();
      await final(id, true);
      await runReconciliation(ops, ENT, key());
      expect(await lines(id)).toEqual(["debit own_wallet_clearing 5000", "credit accounts_receivable 5000 INV-RC-J2"]);
    });

    it("is not proposed for a match in another currency than the company's, and the audit entry says so", async () => {
      const usd = ((await own(sql`select receipt_tx_hash h from payment_allocations where order_id = 'INV-RC-USD' and status = 'approved'`)).rows[0] as { h: string }).h;
      expect((await journalEntries(ops)).some((j) => j.id.includes(usd))).toBe(false);
      expect((await own(sql`select 1 from audit_events where action = 'merchant_allocation_approved' and entity_id like ${`%${usd}%`} and summary like '%not in the company''s own currency%'`)).rows).toHaveLength(1);
    });
  });

  describe("and its \"unidentified receipt\" exception", () => {
    const DEPOSIT = depositAddress(USDT, "BK-24817");
    const exId = (id: string) => `EX-UR-${id.split(":").slice(1).join("-")}`;
    const status = async (id: string) => ((await own(sql`select status, closed_at is not null closed from recon_exceptions where org_id = ${seed.orgs.sg} and id = ${exId(id)}`)).rows[0] as { status: string; closed: boolean } | undefined);
    /** A new policy revision makes the next run decide everything again. */
    const rerun = async () => {
      const admin = await ctx("admin@straits-demo.example");
      const { revision, bps } = (await own(sql`select revision, tolerance_bps bps from merchant_policy where org_id = ${seed.orgs.sg} and entity_id = ${ENT}`)).rows[0] as { revision: number; bps: number };
      await updateMerchantPolicy(admin, ENT, { toleranceBps: Number(bps) === 50 ? 51 : 50 }, Number(revision), key());
      expect((await runReconciliation(ops, ENT, key())).body.status).toBe("changed");
    };

    it("closes when a match of the whole payment is approved, and the next run does not reopen it", async () => {
      const id = await receive("RCPT-EX", "100", AT, DEPOSIT); await invoice("INV-RC-EX", 13_500n);
      await runReconciliation(ops, ENT, key());
      expect(await status(id)).toEqual({ status: "open", closed: false });
      const r = await submit(id, "INV-RC-EX", "135.00");
      expect(await status(id)).toEqual({ status: "open", closed: false }); // a proposal answers nothing yet
      await decide(r);
      expect(await status(id)).toEqual({ status: "resolved", closed: true });
      expect((await own(sql`select actor_user_id u from audit_events where org_id = ${seed.orgs.sg} and action = 'merchant_exception_closed_by_match' and entity_id = ${exId(id)}`)).rows).toEqual([{ u: approver.userId }]);
      await rerun();
      expect(await status(id)).toEqual({ status: "resolved", closed: true });
    });

    it("stays open while part of the payment is unexplained, and opens again when a newer match covers less", async () => {
      const id = await receive("RCPT-PART", "200", AT, DEPOSIT); await invoice("INV-RC-P1", 13_500n); await invoice("INV-RC-P2", 27_000n);
      await rerun();
      await decide(await submit(id, "INV-RC-P1", "135.00"));
      expect(await status(id)).toEqual({ status: "open", closed: false });
      await decide(await submit(id, "INV-RC-P2", "270.00"));
      expect(await status(id)).toEqual({ status: "resolved", closed: true });
      await decide(await submit(id, "INV-RC-P1", "135.00"));
      expect(await status(id)).toEqual({ status: "open", closed: false });
      await rerun();
      expect(await status(id)).toEqual({ status: "open", closed: false });
    });

    it("a provider record that arrives after the run claims the transfer at once, and the next run closes the exception", async () => {
      await invoice("INV-RC-LATE", 1_350n);
      await own(sql`insert into merchant_quotes (org_id, quote_id, order_id, network, token_contract, deposit_address, quoted_base_units, rate, rate_source, rate_at, created_at, expires_at)
        values (${seed.orgs.sg}, 'Q-RC-LATE', 'INV-RC-LATE', 'tron', ${USDT.contract}, 'TRcLateFictional', 10000000, '1.35', 'fictional', ${AT}, '2026-11-24T02:00:00Z', '2026-11-25T03:30:00Z')`);
      const id = await receive("RCPT-LATE", "10", AT, "TRcLateFictional");
      await rerun();
      expect(await status(id)).toEqual({ status: "open", closed: false });
      expect(await pick("RCPT-LATE")()).toMatchObject({ receipt: true });
      await own(sql`insert into provider_payment_records (org_id, provider_payment_id, quote_id, status_claim, received_base_units, credited_minor, credited_currency, record)
        values (${seed.orgs.sg}, 'PP-RC-LATE', 'Q-RC-LATE', 'paid', 10000000, 1350, 'SGD', '{"ref": {"quoteId": "Q-RC-LATE"}, "executedRate": "1.35"}'::jsonb)`);
      // the old exception is still open, yet the same money can no longer be matched a second time as a receipt
      expect(await pick("RCPT-LATE")()).toMatchObject({ receipt: false });
      expect(await code(saveAllocationDraft(ops, id, { allocations: [{ orderId: "INV-RC-LATE", amount: "13.50" }] }, key()))).toBe("RECEIPT_BLOCKED");
      await rerun();
      expect(await status(id)).toEqual({ status: "resolved", closed: true });
    });
  });
});
