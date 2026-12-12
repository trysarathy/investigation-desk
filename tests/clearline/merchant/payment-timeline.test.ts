/**
 * ux/payment-timeline: the payment page's five-step timeline, derived from a stored match record (display only).
 * Fixtures copy the shape of three demo records (fictional data): matched, exception at the chain step, batch not tied.
 */
import { describe, expect, it } from "vitest";
import { paymentTimeline, plainReason, type TimelineInput } from "@/lib/clearline/merchant/payment-timeline";

const base: TimelineInput = {
  decision: "matched", decidingStep: 5, ruleId: "M5.batch.tied_verified",
  invoice: { amountMinor: "110000", currency: "SGD" },
  transfers: [{ txHash: "0xfict_eth_tx_24853", amountBaseUnits: "814814815", decimals: 6, symbol: "USDC", confirmations: 40 }],
  pending: [],
  providerRecords: [{ statusClaim: "paid", creditedMinor: "110000", batchId: "B-1125-SGD" }],
  bank: { batchIds: ["B-1125-SGD"], batchTied: true, bankLineIds: ["BL-SG-1126-02"] },
  bankLines: [{ lineId: "BL-SG-1126-02", amountMinor: "4022868", currency: "SGD" }],
  attention: null, differences: [], balanceLabel: "fully credited",
};
const states = (x: TimelineInput) => paymentTimeline(x).steps.map((s) => `${s.key}:${s.state}`);

describe("paymentTimeline", () => {
  it("ticks every step of a matched payment, each with its key fact", () => {
    const t = paymentTimeline(base);
    expect(states(base)).toEqual(["order:done", "provider:done", "transfer:done", "batch:done", "bank:done"]);
    expect(t.steps.map((s) => s.fact)).toEqual([
      "Invoice SGD 1,100.00", "Provider: paid, credits SGD 1,100.00", "814.814815 USDC · 0xfict\u2060…\u20604853, 40 confirmations",
      "Batch B-1125-SGD tied", "Bank line BL-SG-1126-02 SGD 40,228.68",
    ]);
    expect(t.steps.every((s) => s.why === null)).toBe(true);
    expect(t.summary).toBe("No differences: the records agree, and the invoice is fully credited.");
    expect(t.nextStep).toBeNull();
  });

  it("flags the chain step red for an exception there, and leaves later steps not yet", () => {
    const x: TimelineInput = {
      ...base, decision: "exception", decidingStep: 2, ruleId: "M2.reference.no_chain_transfer", transfers: [],
      providerRecords: [{ statusClaim: "paid", creditedMinor: "309189" }], invoice: { amountMinor: "309189", currency: "SGD" },
      bank: { batchIds: [], batchTied: false, bankLineIds: [] }, bankLines: [], balanceLabel: "nothing received yet",
      attention: { reason: "The provider reports a payment, but no transfer reached a deposit address issued for this order. A provider status is a claim, not proof.", nextStep: "Check the order, the quote and the provider record, then decide by hand." },
    };
    const t = paymentTimeline(x);
    expect(states(x)).toEqual(["order:done", "provider:done", "transfer:exception", "batch:not_yet", "bank:not_yet"]);
    expect(t.steps[2].why).toBe("No transfer to this order's address");
    expect(t.summary).toBe(x.attention!.reason);
    expect(t.nextStep).toBe(x.attention!.nextStep);
  });

  it("flags the batch step of a payment whose batch does not tie, without the internal check name", () => {
    const x: TimelineInput = {
      ...base, decision: "exception", decidingStep: 5, ruleId: "M5.batch.not_tied",
      bank: { batchIds: ["B-1124-SGD"], batchTied: false, bankLineIds: ["BL-SG-1125-02"] },
      attention: { reason: "Settlement batch B-1124-SGD does not tie to the cent (noUnexplained).", nextStep: "Get the settlement report and the bank statement for this batch and find the gap." },
    };
    const t = paymentTimeline(x);
    expect(states(x)).toEqual(["order:done", "provider:done", "transfer:done", "batch:exception", "bank:done"]);
    expect(t.steps[3]).toMatchObject({ why: "Does not tie to the cent", fact: "Batch B-1124-SGD, not tied" });
    expect(t.summary).toBe("Settlement batch B-1124-SGD does not tie to the cent.");
  });

  it("shows a review in amber, and an untied batch outside the decision as not yet", () => {
    const x: TimelineInput = {
      ...base, decision: "suggested_for_review", decidingStep: 1, ruleId: "M1.finality.pending", transfers: [], pending: [{ txHash: "0xabc" }],
      bank: { batchIds: ["B-1"], batchTied: false, bankLineIds: [] }, bankLines: [],
      attention: { reason: "No final transfer yet.", nextStep: "Wait for the network's finality rule, then rerun." },
    };
    expect(states(x)).toEqual(["order:done", "provider:done", "transfer:review", "batch:not_yet", "bank:not_yet"]);
    expect(paymentTimeline(x).steps[2]).toMatchObject({ why: "Not final yet", fact: "1 transfer seen, not final yet" });
  });

  it("explains a match with a difference by its own difference reason", () => {
    expect(paymentTimeline({ ...base, decision: "matched_with_difference", decidingStep: 4, ruleId: "M4.tolerance.within_band", differences: [{ reason: "Received 999.00 USDT of 1,000.00 USDT." }] }).summary).toBe("Received 999.00 USDT of 1,000.00 USDT.");
    expect(plainReason("Batch X does not tie (netEqualsBankLine).")).toBe("Batch X does not tie.");
  });
});
