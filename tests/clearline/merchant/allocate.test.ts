/**
 * B2: split payments. suggestAllocations proposes (reference, then exact sums within the band, then dates; nothing on a
 * tie); the engine settles an invoice only from allocations two people confirmed, and only where steps 1-4 failed on
 * the amount alone. Fictional case 1 data.
 */
import { describe, expect, it } from "vitest";
import type { ChainTransfer, ConfirmedAllocation, ReconcileInput } from "@/lib/clearline/merchant";
import { suggestAllocations, type OpenInvoice } from "@/lib/clearline/merchant/allocate";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { only, reconcile, retie } from "./helpers";

const [A, B] = ["BK-24817", "BK-24823"];
const PAY = "tron|fict_tron_tx_24823|0";
/** One 3,000 USDT payment to B's deposit address pays A (1,000 USDT, SGD 1,350.00) and B (2,000 USDT, SGD 2,700.00). */
function split(): ReconcileInput {
  const i = only(case1(), [A, B]);
  const transfers = i.transfers.filter((t) => t.txHash === "fict_tron_tx_24823").map((t) => ({ ...t, amountBaseUnits: 3_000_000_000n, source: "chain_client" as const }));
  const providerRecords = i.providerRecords.map((r) => (r.ref.quoteId === "Q-24823" ? { ...r, statusClaim: "overpaid" as const, receivedBaseUnits: 3_000_000_000n, creditedMinor: 405_000n, executedRate: "1.3500" } : r));
  return retie({ ...i, transfers, providerRecords });
}
const withT = (patch: Partial<ChainTransfer>): ReconcileInput => { const i = split(); return { ...i, transfers: i.transfers.map((t) => ({ ...t, ...patch })) }; };
const both: ConfirmedAllocation[] = [
  { paymentKey: PAY, orderId: A, amountBaseUnits: 1_000_000_000n, amountMinor: 135_000n },
  { paymentKey: PAY, orderId: B, amountBaseUnits: 2_000_000_000n, amountMinor: 270_000n },
];
const v = (input: ReconcileInput, id: string) => { const r = reconcile(input).records.find((x) => x.orderId === id)!; return [r.explanation.decision, r.explanation.ruleId]; };

describe("the engine uses only confirmed allocations", () => {
  it("without allocations nothing changes: A has nothing, B is overpaid", () => {
    expect(v(split(), A)).toEqual(["exception", "M2.reference.no_chain_transfer"]);
    expect(v(split(), B)[1]).toBe("M4.tolerance.overpayment_beyond_band");
  });

  it("[M4.allocation.confirmed] confirmed parts that add up exactly settle both invoices, naming the payment", () => {
    const r = reconcile({ ...split(), allocations: both });
    for (const id of [A, B]) {
      const rec = r.records.find((x) => x.orderId === id)!;
      expect([rec.explanation.decision, rec.explanation.ruleId, rec.ledger.balanceState, rec.attention]).toEqual(["matched", "M4.allocation.confirmed", "fully_credited", undefined]);
      expect(rec.explanation.history.at(-1)!.detail).toContain(PAY);
    }
    expect(r.exceptions.filter((e) => e.orderId === A || e.orderId === B)).toEqual([]);
  });

  it("[M4.allocation.not_applied] parts that do not add up to the invoice settle nothing and say why", () => {
    const r = reconcile({ ...split(), allocations: [{ ...both[0], amountMinor: 100_000n }, both[1]] });
    const a = r.records.find((x) => x.orderId === A)!;
    expect([a.explanation.decision, a.explanation.ruleId]).toEqual(["exception", "M2.reference.no_chain_transfer"]);
    expect(a.explanation.history.at(-1)).toMatchObject({ ruleId: "M4.allocation.not_applied", outcome: "fail" });
    expect(a.explanation.history.at(-1)!.detail).toContain("settle SGD 1,000.00 of SGD 1,350.00");
  });

  it("a payment that is not final, or not read by Clearline, settles nothing", () => {
    const pending = withT({ confirmations: 3 });
    expect(v({ ...pending, allocations: both }, A)).toEqual(["exception", "M2.reference.no_chain_transfer"]);
    const fixture = withT({ source: "recorded_fixture" });
    expect(v({ ...fixture, allocations: both }, A)).toEqual(["exception", "M2.reference.no_chain_transfer"]);
  });

  it("never settles from a look-alike token, even where the order then looks unpaid", () => {
    const i = withT({ tokenContract: "T_FICTIONAL_LOOKALIKE_USDT", claimedSymbol: "USDT" });
    const r = reconcile({ ...i, allocations: both });
    for (const id of [A, B]) {
      const rec = r.records.find((x) => x.orderId === id)!;
      expect(rec.explanation.decision).toBe("exception");
      expect(rec.explanation.history.at(-1)!.detail).toContain("not in a configured token");
    }
  });

  it("never overrides a finding that is not about the amount (a provider naming another order's quote)", () => {
    const i = split();
    const providerRecords = i.providerRecords.map((r) => (r.ref.quoteId === "Q-24823" ? { ...r, ref: { quoteId: "Q-24817" } } : r));
    const r = reconcile({ ...retie({ ...i, providerRecords }), allocations: both }).records.find((x) => x.orderId === B)!;
    expect(r.explanation.ruleId).not.toBe("M4.allocation.confirmed");
    expect(r.explanation.decision).not.toBe("matched");
  });
});

describe("suggestAllocations proposes, never decides", () => {
  const usdt = case1().quotes[0].token;
  const inv = (orderId: string, units: bigint, issuedAt: string): OpenInvoice => ({ orderId, currency: "SGD", issuedAt, remainingMinor: (units * 135n) / 1_000_000n, quote: { token: usdt, quotedBaseUnits: units, rate: "1.3500" } });
  const policy = { tolerancePct: 50, toleranceAbsMinor: 500n, toleranceCombine: "larger" as const };
  const pay = (units: bigint, referencedOrderId?: string) => ({ paymentKey: PAY, amountBaseUnits: units, token: usdt, referencedOrderId });

  it("reference first, then the open invoice that makes the exact sum", () => {
    const s = suggestAllocations(pay(3_000_000_000n, B), [inv(A, 1_000_000_000n, "2026-11-01T00:00:00Z"), inv(B, 2_000_000_000n, "2026-11-02T00:00:00Z"), inv("BK-9", 500_000_000n, "2026-10-01T00:00:00Z")], policy, 6);
    expect(s).toMatchObject({ status: "suggested", basis: "reference_and_sum", leftBaseUnits: 0n });
    if (s.status === "suggested") expect(s.parts.map((p) => [p.orderId, p.amountBaseUnits, p.amountMinor])).toEqual([[B, 2_000_000_000n, 270_000n], [A, 1_000_000_000n, 135_000n]]);
  });

  it("a short payment within the band: the newest invoice takes the shortfall", () => {
    const s = suggestAllocations(pay(2_998_000_000n), [inv(A, 1_000_000_000n, "2026-11-01T00:00:00Z"), inv(B, 2_000_000_000n, "2026-11-02T00:00:00Z")], policy, 6);
    expect(s.status === "suggested" && s.parts.map((p) => [p.orderId, p.amountBaseUnits, p.amountMinor])).toEqual([[A, 1_000_000_000n, 135_000n], [B, 1_998_000_000n, 269_730n]]);
  });

  it("dates break a tie; an exact tie suggests nothing", () => {
    const older = suggestAllocations(pay(1_000_000_000n), [inv("BK-new", 1_000_000_000n, "2026-11-05T00:00:00Z"), inv("BK-old", 1_000_000_000n, "2026-11-01T00:00:00Z")], policy, 6);
    expect(older.status === "suggested" && older.parts.map((p) => p.orderId)).toEqual(["BK-old"]);
    const same = suggestAllocations(pay(1_000_000_000n), [inv("BK-x", 1_000_000_000n, "2026-11-01T00:00:00Z"), inv("BK-y", 1_000_000_000n, "2026-11-01T00:00:00Z")], policy, 6);
    expect(same).toMatchObject({ status: "none", reason: expect.stringContaining("More than one combination") });
  });

  it("nothing fits within the band, another token or another currency: no suggestion", () => {
    expect(suggestAllocations(pay(1_500_000_000n), [inv(A, 1_000_000_000n, "2026-11-01T00:00:00Z")], policy, 6).status).toBe("none");
    const other = { ...inv(A, 1_000_000_000n, "2026-11-01T00:00:00Z"), quote: { token: { ...usdt, contract: "T_OTHER" }, quotedBaseUnits: 1_000_000_000n, rate: "1.3500" } };
    expect(suggestAllocations(pay(1_000_000_000n), [other], policy, 6).status).toBe("none");
  });
});
