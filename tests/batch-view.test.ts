/** v3 Step 10 (§10 screen 6): the Batch view — one bank credit against N payments, from the engine's own bridge. */
import { describe, expect, it } from "vitest";
import { batchView } from "../src/lib/clearline/merchant/batch-view";
import type { BatchBridge } from "../src/lib/clearline/merchant/bridge";

const checksOk = { linesEqualGross: true, bridgeEqualsGross: true, grossLessFeesRefundsEqualsNet: true, netEqualsBankLine: true, noUnexplained: true };
const bridge = (over: Partial<BatchBridge> = {}): BatchBridge => ({
  batchId: "BATCH-07", currency: "SGD", paymentIds: ["P1", "P2", "P3"], bankLineId: "BL-1", tied: true,
  lines: [
    { kind: "gross", label: "Gross, batch BATCH-07 (3 payments)", amountMinor: 30000n, paymentIds: ["P1", "P2", "P3"], orderIds: [], reason: "" },
    { kind: "provider_fee", label: "Provider fee", amountMinor: -450n, paymentIds: [], orderIds: [], reason: "" },
    { kind: "refund_netted", label: "Refund (INV-2)", amountMinor: -1000n, paymentIds: [], orderIds: [], reason: "" },
    { kind: "net", label: "Net = bank credit", amountMinor: 28550n, paymentIds: [], orderIds: [], reason: "" },
  ],
  checks: checksOk, ...over,
}) as unknown as BatchBridge;
const line = (bankLineId: string, amountMinor: bigint, description: string, extra: Record<string, string> = {}) =>
  ({ bankLineId, currency: "SGD" as const, amountMinor, valueDate: "2026-11-04", description, ...extra });

describe("batchView", () => {
  it("a tied batch: N payments → gross → fees → refunds → net = bank credit, residual 0, the chosen line explained", () => {
    const v = batchView(bridge(), [line("BL-1", 28550n, "PAYOUT BATCH-07"), line("BL-9", 500n, "Coffee")]);
    expect(v.headline).toBe("3 payments (SGD 300.00 gross) → bank credit SGD 285.50: tied to the cent.");
    expect(v.steps.map((s) => s.text)).toEqual(["SGD 300.00", "−SGD 4.50", "−SGD 10.00", "SGD 285.50"]);
    expect(v.residual).toEqual({ minor: 0n, text: "Residual SGD 0.00: the bank credit equals the net." });
    expect(v.candidates).toHaveLength(1); // an unrelated line with another amount is not a candidate
    expect(v.candidates[0]).toMatchObject({ bankLineId: "BL-1", chosen: true, namesBatch: "description", amountEqualsNet: true });
    expect(v.ambiguity).toBeNull();
    expect(v.checks.every((c) => c.ok)).toBe(true);
  });

  it("a credit that differs from the net: signed residual, stays open, the failing check listed first", () => {
    const v = batchView(bridge({ tied: false, checks: { ...checksOk, netEqualsBankLine: false } }), [line("BL-1", 28500n, "PAYOUT BATCH-07")]);
    expect(v.residual).toEqual({ minor: -50n, text: "Residual −SGD 0.50 (bank credit − net). It stays open." });
    expect(v.headline).toMatch(/not tied\.$/);
    expect(v.checks[0]).toEqual({ ok: false, sentence: "No bank credit equals the net." });
    expect(v.candidates[0].why).toMatch(/amount differs from the net/);
  });

  it("two credits naming the batch with the net amount: ambiguity stated, the reference-named one chosen", () => {
    const v = batchView(bridge({ bankLineId: "BL-2" }), [line("BL-1", 28550n, "PAYOUT BATCH-07"), line("BL-2", 28550n, "PAYOUT", { remittanceRef: "BATCH-07" })]);
    expect(v.candidates.map((c) => [c.bankLineId, c.chosen, c.namesBatch])).toEqual([["BL-2", true, "reference"], ["BL-1", false, "description"]]);
    expect(v.ambiguity).toBe("2 bank credits name this batch with the net amount (BL-2, BL-1). Clearline used BL-2; check the other is not a duplicate.");
  });

  it("no credit names the batch: no residual shown as 0, and a same-amount line is not chosen", () => {
    const v = batchView(bridge({ bankLineId: null, tied: false, checks: { ...checksOk, netEqualsBankLine: false } }), [line("BL-5", 28550n, "Incoming transfer")]);
    expect(v.residual).toEqual({ minor: null, text: "No bank credit found for this batch, so there is no residual to show yet." });
    expect(v.headline).toBe("3 payments (SGD 300.00 gross) → no bank credit found: not tied.");
    expect(v.candidates[0]).toMatchObject({ chosen: false, namesBatch: "no", amountEqualsNet: true });
    expect(v.candidates[0].why).toMatch(/an amount alone never ties a batch/);
    expect(v.ambiguity).toBe("1 bank credit has the net amount but does not name the batch, so none was chosen.");
  });

  it("ignores credits in another currency", () => {
    const v = batchView(bridge(), [line("BL-1", 28550n, "PAYOUT BATCH-07"), { ...line("BL-USD", 28550n, "PAYOUT BATCH-07"), currency: "USD" as never }]);
    expect(v.candidates.map((c) => c.bankLineId)).toEqual(["BL-1"]);
  });
});
