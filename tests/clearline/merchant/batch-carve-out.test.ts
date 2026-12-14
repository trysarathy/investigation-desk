/**
 * B-03 (customer test): one exception payment no longer holds its whole settlement batch open. A payment already raised
 * as an exception at steps 1–4 is carved out of the tie-out by name; the batch still ties only when gross − fees −
 * refunds = net = the bank line exactly, and the carved-out payment is never closed by its batch.
 */
import { describe, expect, it } from "vitest";
import { case2Usd } from "@/lib/clearline/merchant/fixtures/case2";
import { minor } from "@/lib/clearline/merchant/fixtures/common";
import { merchant } from "@/lib/clearline";
import type { ReconcileInput } from "@/lib/clearline/merchant";
import { reconcile } from "./helpers";

const ODD = "BK-24903"; // PP-24903, USD 1,250.00
const ODD_PAYMENT = "PP-24903";

/** Batch B-1125-USD (7 payments, fee 94.50, net 9,355.50 = the bank line) with one payment the provider says is paid but
 * that has no transfer on chain: the provider's claim is not proof, so it is an exception at steps 1–4. */
function oneOddPayment(): ReconcileInput {
  const input = case2Usd();
  const rec = input.providerRecords.find((r) => r.providerPaymentId === ODD_PAYMENT)!;
  return { ...input, transfers: input.transfers.filter((t) => t.txHash !== rec.transferRef!.txHash) };
}

describe("B-03: partial batch tie-out", () => {
  it("the odd payment is an exception before step 5 (a provider claim with no chain transfer)", () => {
    const m = reconcile(oneOddPayment()).records.find((r) => r.orderId === ODD)!;
    expect(m.explanation.decision).toBe("exception");
    expect(m.explanation.decidingStep).toBeLessThan(5);
  });

  it("the batch ties with the exception carved out; the clean payments close and the odd one stays open", () => {
    const r = reconcile(oneOddPayment());
    const b = r.bridges.find((x) => x.batchId === "B-1125-USD")!;
    expect(b.tied).toBe(true);
    expect(b.settlementVerified).toBe(true);
    expect(b.checks).toMatchObject({ linesEqualGross: true, bridgeEqualsGross: true, grossLessFeesRefundsEqualsNet: true, netEqualsBankLine: true, noUnexplained: true });
    expect(b.lines.some((l) => l.kind === "unexplained")).toBe(false);
    const carved = b.lines.filter((l) => l.kind === "exception_carved_out");
    expect(carved.map((l) => [l.paymentIds, l.amountMinor])).toEqual([[[ODD_PAYMENT], minor("1250.00")]]);
    expect(b.carvedOut?.map((c) => [c.paymentId, c.orderId, c.amountMinor, c.exceptionId])).toEqual([[ODD_PAYMENT, ODD, minor("1250.00"), `EX-${ODD}`]]);
    expect(b.carveOutNote).toBe(`Batch B-1125-USD ties except ${ODD_PAYMENT} (${ODD}), USD 1,250.00, open as exception EX-${ODD}. It ties for its other 6 payments; the carved-out payment stays open and is never closed by the batch.`);

    // the 6 clean payments close with the batch
    const clean = r.records.filter((x) => x.orderId !== ODD);
    expect(clean).toHaveLength(6);
    for (const x of clean) {
      expect([x.orderId, x.explanation.decision, x.explanation.ruleId]).toEqual([x.orderId, "matched", "M5.batch.tied_verified"]);
      expect(x.bank).toMatchObject({ batchTied: true, settled: false, settlementVerified: true });
    }
    // 0 false closes: the odd payment keeps its own exception and is not tied, verified or settled by the batch
    const odd = r.records.find((x) => x.orderId === ODD)!;
    expect(odd.explanation.decision).toBe("exception");
    expect(odd.bank).toMatchObject({ batchIds: ["B-1125-USD"], batchTied: false, settlementVerified: false, settled: false, evidence: "none" });
    expect(r.exceptions.map((e) => e.orderId)).toEqual([ODD]);
  });

  it("the settlement journal books the full bank credit and says which payment was carved out", () => {
    const input = oneOddPayment();
    const setl = merchant.proposeJournals(input, reconcile(input)).find((j) => j.id === "JP-SETL-B-1125-USD")!;
    expect(setl.memo).toContain(`ties except ${ODD_PAYMENT} (${ODD}), USD 1,250.00, open as exception EX-${ODD}`);
    expect(setl.lines.find((l) => l.account === "bank")!.amountMinor).toBe(minor("9355.50"));
  });

  it("never ties when the amounts do not add up, even with the exception carved out (bank line one cent short)", () => {
    const input = oneOddPayment();
    const r = reconcile({ ...input, bankLines: input.bankLines.map((l) => ({ ...l, amountMinor: l.amountMinor - 1n })) });
    const b = r.bridges[0];
    expect([b.tied, b.checks.netEqualsBankLine, b.checks.noUnexplained]).toEqual([false, false, true]);
    expect(b.carveOutNote).toBe(`Batch B-1125-USD does not tie, even with ${ODD_PAYMENT} (${ODD}), USD 1,250.00, open as exception EX-${ODD} carved out.`);
    for (const x of r.records) expect(x.explanation.decision).toBe("exception");
    expect(r.records.filter((x) => x.orderId !== ODD).every((x) => x.explanation.ruleId === "M5.batch.not_tied")).toBe(true);
  });

  it("never ties when the batch gross does not equal its payments (the carved-out amount still counts, exactly)", () => {
    const input = oneOddPayment();
    // the settlement report's gross, net and bank line all leave out the odd payment: gross − fees = net = bank, but the
    // payments in the batch add up to 1,250.00 more than the gross, so nothing ties
    const gross = minor("8200.00");
    const batches = input.batches.map((x) => ({ ...x, grossMinor: gross, netMinor: gross - x.feesMinor }));
    const r = reconcile({ ...input, batches, bankLines: input.bankLines.map((l) => ({ ...l, amountMinor: gross - batches[0].feesMinor })) });
    const b = r.bridges[0];
    expect([b.tied, b.checks.linesEqualGross, b.checks.grossLessFeesRefundsEqualsNet, b.checks.netEqualsBankLine]).toEqual([false, false, true, true]);
    expect(r.records.some((x) => x.explanation.decision === "matched")).toBe(false);
  });

  it("a payment that is not an exception and cannot be explained still holds the batch open (unexplained)", () => {
    const input = oneOddPayment();
    // the same payment, now with no batch-day explanation but NOT an exception: an order the engine does not know
    const r = reconcile({ ...input, invoices: input.invoices.filter((i) => i.orderId !== ODD), quotes: input.quotes.filter((q) => q.orderId !== ODD) });
    const b = r.bridges[0];
    expect([b.tied, b.checks.noUnexplained, b.carvedOut]).toEqual([false, false, undefined]);
  });
});
