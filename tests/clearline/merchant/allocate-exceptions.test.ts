/**
 * B4: split payments' typed differences, each with an owner and an exception, never making a decision less strict:
 * over_allocated (exception), allocation_remainder of an invoice or of a payment (review), allocation_open (review).
 * Fictional case 1 data: one 3,000 USDT payment to BK-24823's address, for BK-24817 (1,000) and BK-24823 (2,000).
 */
import { describe, expect, it } from "vitest";
import type { ConfirmedAllocation, ReconcileInput } from "@/lib/clearline/merchant";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { only, reconcile, retie } from "./helpers";

const [A, B] = ["BK-24817", "BK-24823"];
const PAY = "tron|fict_tron_tx_24823|0";
function split(): ReconcileInput {
  const i = only(case1(), [A, B]);
  const transfers = i.transfers.filter((t) => t.txHash === "fict_tron_tx_24823").map((t) => ({ ...t, amountBaseUnits: 3_000_000_000n, source: "chain_client" as const }));
  const providerRecords = i.providerRecords.map((r) => (r.ref.quoteId === "Q-24823" ? { ...r, statusClaim: "overpaid" as const, receivedBaseUnits: 3_000_000_000n, creditedMinor: 405_000n, executedRate: "1.3500" } : r));
  return retie({ ...i, transfers, providerRecords });
}
const part = (orderId: string, units: bigint, minor: bigint): ConfirmedAllocation => ({ paymentKey: PAY, orderId, amountBaseUnits: units, amountMinor: minor });
const run = (allocations: ConfirmedAllocation[], extra: Partial<ReconcileInput> = {}) => {
  const r = reconcile({ ...split(), allocations, ...extra });
  const rec = (id: string) => r.records.find((x) => x.orderId === id)!;
  return { r, rec, ex: (id: string) => r.exceptions.filter((e) => e.orderId === id).map((e) => [e.ruleId, e.owner]) };
};

describe("B4: typed differences of split payments", () => {
  it("[M4.allocation.over_allocated] confirmed parts beyond the invoice → exception, owner Finance Controller, never capped", () => {
    const { rec, ex } = run([part(A, 1_000_000_000n, 140_000n), part(B, 2_000_000_000n, 270_000n)]);
    const a = rec(A);
    expect([a.explanation.decision, a.explanation.ruleId]).toEqual(["exception", "M4.allocation.over_allocated"]);
    expect(a.explanation.differences.find((d) => d.type === "over_allocated")!.amountMinor).toBe(5_000n);
    expect(ex(A)).toContainEqual(["M4.allocation.over_allocated", "Finance Controller"]);
    expect(rec(B).explanation.ruleId).toBe("M4.allocation.confirmed"); // the other part is unaffected
  });

  it("[M4.allocation.remainder] part of an invoice left → review with the open amount; part of the payment left → review on the order that received it", () => {
    const { rec, ex } = run([part(A, 500_000_000n, 67_500n), part(B, 2_000_000_000n, 270_000n)]);
    const a = rec(A);
    expect([a.explanation.decision, a.explanation.ruleId]).toEqual(["suggested_for_review", "M4.allocation.remainder"]);
    expect(a.explanation.differences.find((d) => d.type === "allocation_remainder")!.amountMinor).toBe(-67_500n);
    expect(a.attention?.owner).toBe("Payment Operations");
    expect([a.ledger.creditedMinor, a.ledger.openBalanceMinor, a.ledger.balanceState]).toEqual([67_500n, 67_500n, "part_paid"]);
    expect(ex(A)).toEqual([["M4.allocation.remainder", "Payment Operations"]]); // replaces "nothing arrived"
    const b = rec(B);
    const left = b.explanation.differences.find((d) => d.type === "allocation_remainder")!;
    expect([left.token?.baseUnits, left.amountMinor]).toEqual([500_000_000n, 67_500n]); // 500 USDT at the quote's 1.35
    expect([b.explanation.decision, b.explanation.ruleId]).toEqual(["suggested_for_review", "M4.allocation.remainder"]);
    expect(ex(B)).toContainEqual(["M4.allocation.remainder", "Payment Operations"]);
  });

  it("[M4.allocation.open] a split waiting for confirmation too long → review, owner Finance Controller", () => {
    const { rec, ex } = run([], { overdueAllocations: [{ paymentKey: PAY, orderId: A, amountMinor: 135_000n, proposedAt: "2026-11-01T00:00:00.000Z" }] });
    const a = rec(A);
    expect(a.explanation.differences.find((d) => d.type === "allocation_open")!.reason).toContain("proposed 2026-11-01");
    // A was already an exception (nothing arrived): the waiting split never makes it less strict
    expect([a.explanation.decision, a.explanation.ruleId]).toEqual(["exception", "M2.reference.no_chain_transfer"]);
    expect(ex(A)).toContainEqual(["M4.allocation.open", "Finance Controller"]);
  });

  it("an exact split raises nothing new", () => {
    const { r } = run([part(A, 1_000_000_000n, 135_000n), part(B, 2_000_000_000n, 270_000n)]);
    expect(r.records.flatMap((x) => x.explanation.differences.map((d) => d.type))).toEqual([]);
    expect(r.exceptions.filter((e) => e.ruleId.startsWith("M6."))).toEqual([]);
  });
});
