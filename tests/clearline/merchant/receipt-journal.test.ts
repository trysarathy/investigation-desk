/** v4 P3 (B99): the journal entry of a matched payment to the company's own wallet. Fictional data. */
import { describe, expect, it } from "vitest";
import { planXeroPosting } from "@/lib/accounting/post/xero-plan";
import { proposeReceiptJournal, type MatchedReceipt } from "@/lib/clearline/merchant/receipt-journal";

const receipt = (o: Partial<MatchedReceipt> = {}): MatchedReceipt => ({
  network: "tron", txHash: "fict_tx", logIndex: 0, entity: { id: "E", functionalCurrency: "SGD", utcOffsetMinutes: 480 }, currency: "SGD", valueMinor: 100_000n, covered: true,
  at: "2026-10-31T23:30:00.000Z", valuation: "740.74 USDT at 1.3500 SGD per USDT (Fictional Rate Desk)", allocations: [{ orderId: "A", amountMinor: 60_000n }, { orderId: "B", amountMinor: 40_000n }], ...o,
});
const text = (r: MatchedReceipt) => proposeReceiptJournal(r)?.lines.map((l) => `${l.side === "debit" ? "Dr" : "Cr"} ${l.account} ${l.amountMinor}`);
const net = (r: MatchedReceipt) => proposeReceiptJournal(r)!.lines.reduce((s, l) => s + (l.side === "debit" ? l.amountMinor : -l.amountMinor), 0n);

describe("proposeReceiptJournal", () => {
  it("books the payment to its own account, one receivable line per invoice, on the block's date in the company's zone", () => {
    expect(text(receipt())).toEqual(["Dr own_wallet_clearing 100000", "Cr accounts_receivable 60000", "Cr accounts_receivable 40000"]);
    expect(proposeReceiptJournal(receipt())).toMatchObject({ id: "JP-RCPT-tron-fict_tx-0", entryDate: "2026-11-01", postingRuleStatus: "pending_sign_off", status: "proposed" });
  });
  it("within tolerance books all of it: a shortfall two people accepted, or a small excess owed to the customer", () => {
    const short = receipt({ valueMinor: 99_980n }), over = receipt({ valueMinor: 100_020n });
    expect(text(short)).toEqual(["Dr own_wallet_clearing 99980", "Dr payment_shortfall_expense 20", "Cr accounts_receivable 60000", "Cr accounts_receivable 40000"]);
    expect(text(over)).toEqual(["Dr own_wallet_clearing 100020", "Cr accounts_receivable 60000", "Cr accounts_receivable 40000", "Cr customer_overpayments 20"]);
    expect([net(short), net(over)]).toEqual([0n, 0n]);
  });
  it("beyond tolerance books only what was matched, and says what is left out", () => {
    const part = receipt({ valueMinor: 150_000n, covered: false });
    expect(text(part)).toEqual(["Dr own_wallet_clearing 100000", "Cr accounts_receivable 60000", "Cr accounts_receivable 40000"]);
    expect(proposeReceiptJournal(part)!.memo).toContain("SGD 500.00 of it is not matched");
  });
  it("books nothing in another currency than the company's, or with nothing matched", () => {
    expect(proposeReceiptJournal(receipt({ currency: "USD" }))).toBeNull();
    expect(proposeReceiptJournal(receipt({ allocations: [] }))).toBeNull();
  });
  it("would reach Xero as invoice payments plus one balanced move into the wallet's account (posting itself stays off)", () => {
    const plan = planXeroPosting({ journalId: "J", lines: proposeReceiptJournal(receipt())!.lines });
    expect(plan.payments).toEqual([{ orderId: "A", amountMinor: 60_000n }, { orderId: "B", amountMinor: 40_000n }]);
    expect(plan.journal).toEqual([{ account: "own_wallet_clearing", signedMinor: 100_000n }, { account: "provider_clearing", signedMinor: -100_000n }]);
  });
});
