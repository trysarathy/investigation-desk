/**
 * feat/split-payments, the pure rules: the split search (M4.split.sum), several payments to one invoice, over-allocation
 * and the typed remainder. Integer minor units only. Fictional data.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_SPLIT_INVOICES, SPLIT_RULE, checkAllocations, explainAllocations, invoicePaidState, paymentRemainder, referencePrefix, suggestSplit, toleranceBand,
  type OpenInvoice,
} from "@/lib/clearline/merchant/allocations";

// SGD policy: the larger of 0.5% and SGD 5.00
const POLICY = { tolerancePct: 50, toleranceAbsMinor: 500n, toleranceCombine: "larger" as const };
const AT = "2026-11-20T10:00:00.000Z";
const inv = (orderId: string, remainingMinor: bigint, issuedAt = "2026-11-10T00:00:00.000Z", currency = "SGD"): OpenInvoice => ({ orderId, remainingMinor, issuedAt, currency });

describe("reference prefix and band", () => {
  it("strips the final number and separators", () => {
    expect(referencePrefix("INV-ACME-1001")).toBe("INV-ACME");
    expect(referencePrefix("BK-25102")).toBe("BK");
    expect(referencePrefix("12345")).toBe("");
  });
  it("uses the existing band: max(0.5%, SGD 5.00)", () => {
    expect(toleranceBand(300_000n, POLICY)).toBe(1_500n); // 0.5% of 3,000.00
    expect(toleranceBand(50_000n, POLICY)).toBe(500n);
  });
});

describe("one payment → 3 invoices (M4.split.sum)", () => {
  const invoices = [inv("INV-ACME-1001", 100_000n), inv("INV-ACME-1002", 125_000n), inv("INV-ACME-1003", 75_050n), inv("INV-ACME-1004", 40_000n), inv("INV-OTHER-1", 300_050n - 40_000n)];
  it("suggests the set whose total equals the payment, lists every invoice and the rule", () => {
    const o = suggestSplit({ paymentId: "PP-1", amountMinor: 300_050n, currency: "SGD", at: AT, anchorOrderId: "INV-ACME-1001" }, invoices, POLICY);
    expect(o.kind).toBe("suggestion");
    if (o.kind !== "suggestion") return;
    expect(o.suggestion.ruleId).toBe(SPLIT_RULE);
    expect(o.suggestion.allocations.map((a) => [a.orderId, a.amountMinor])).toEqual([["INV-ACME-1001", 100_000n], ["INV-ACME-1002", 125_000n], ["INV-ACME-1003", 75_050n]]);
    expect(o.suggestion.differenceMinor).toBe(0n);
    for (const id of ["INV-ACME-1001", "INV-ACME-1002", "INV-ACME-1003"]) expect(o.suggestion.explanation).toContain(id);
    expect(o.suggestion.explanation).toContain("M4.split.sum");
    expect(o.suggestion.explanation).toContain("SGD 3,000.50");
    // INV-OTHER-1 has another prefix and is never considered
    expect(o.suggestion.explanation).not.toContain("INV-OTHER");
  });
  it("matches within tolerance, not only exactly", () => {
    const o = suggestSplit({ paymentId: "PP-1", amountMinor: 300_050n - 1_200n, currency: "SGD", at: AT, anchorOrderId: "INV-ACME-1001" }, invoices.slice(0, 3), POLICY);
    expect(o.kind === "suggestion" && o.suggestion.differenceMinor).toBe(-1_200n);
  });
  it("does not split when a single invoice matches", () => {
    const o = suggestSplit({ paymentId: "PP-2", amountMinor: 125_000n, currency: "SGD", at: AT, anchorOrderId: "INV-ACME-1001" }, invoices, POLICY);
    expect(o).toMatchObject({ kind: "single_match", orderId: "INV-ACME-1002" });
  });
  it("ignores invoices outside the date window, in another currency, or already paid", () => {
    const o = suggestSplit({ paymentId: "PP-3", amountMinor: 225_000n, currency: "SGD", at: AT, anchorOrderId: "INV-ACME-1001" },
      [inv("INV-ACME-1001", 100_000n), inv("INV-ACME-1002", 125_000n, "2026-01-01T00:00:00.000Z"), inv("INV-ACME-1005", 125_000n, AT, "USD"), inv("INV-ACME-1006", 0n)], POLICY);
    expect(o.kind).toBe("none");
  });
  it("caps the search at 10 invoices", () => {
    // 11 candidates; only the 11th (latest) completes the sum, so the capped search finds nothing
    const many = Array.from({ length: 11 }, (_, i) => inv(`INV-ACME-${2000 + i}`, i === 10 ? 777_77n : 100_000n + BigInt(i) * 7_919n, `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`));
    const o = suggestSplit({ paymentId: "PP-4", amountMinor: 100_000n + 77_777n, currency: "SGD", at: AT, anchorOrderId: "INV-ACME-2000" }, many, POLICY);
    expect(MAX_SPLIT_INVOICES).toBe(10);
    expect(o.kind).toBe("none");
    if (o.kind === "none") expect(o.reason).toContain("10 open");
  });
});

describe("2 payments → 1 invoice", () => {
  it("is paid when approved allocations reach the amount within tolerance", () => {
    expect(invoicePaidState(500_000n, "SGD", [300_000n], POLICY)).toMatchObject({ status: "part_paid", remainingMinor: 200_000n, difference: { type: "partial_remainder", amountMinor: 200_000n } });
    expect(invoicePaidState(500_000n, "SGD", [300_000n, 199_000n], POLICY)).toMatchObject({ status: "paid", paidMinor: 499_000n, remainingMinor: 1_000n, difference: null });
  });
});

describe("over-allocation and remainders", () => {
  const invs = new Map([["INV-ACME-1001", { amountMinor: 100_000n, currency: "SGD" }], ["INV-ACME-1002", { amountMinor: 125_000n, currency: "SGD" }], ["INV-USD-1", { amountMinor: 1_000n, currency: "USD" }]]);
  const pay = { paymentId: "PP-1", amountMinor: 200_000n, currency: "SGD" as const };
  it("rejects allocating more than the payment beyond tolerance", () => {
    const p = checkAllocations(pay, [{ orderId: "INV-ACME-1001", amountMinor: 100_000n }, { orderId: "INV-ACME-1002", amountMinor: 125_000n }], invs, new Map(), POLICY);
    expect(p.map((x) => x.code)).toEqual(["OVER_ALLOCATED_PAYMENT"]);
  });
  it("rejects allocating more than an invoice beyond tolerance, counting other payments' approved allocations", () => {
    const p = checkAllocations(pay, [{ orderId: "INV-ACME-1001", amountMinor: 60_000n }], invs, new Map([["INV-ACME-1001", 50_000n]]), POLICY);
    expect(p.map((x) => x.code)).toEqual(["OVER_ALLOCATED_INVOICE"]);
  });
  it("accepts a set within tolerance and refuses another currency", () => {
    expect(checkAllocations(pay, [{ orderId: "INV-ACME-1001", amountMinor: 100_000n }, { orderId: "INV-ACME-1002", amountMinor: 100_400n }], invs, new Map(), POLICY)).toEqual([]);
    expect(checkAllocations(pay, [{ orderId: "INV-USD-1", amountMinor: 1_000n }], invs, new Map(), POLICY).map((x) => x.code)).toEqual(["CURRENCY_MISMATCH"]);
  });
  it("flags a remainder outside tolerance as a typed difference", () => {
    expect(paymentRemainder(300_000n, "SGD", [100_000n, 125_000n], POLICY).difference).toMatchObject({ type: "partial_remainder", amountMinor: 75_000n });
    expect(paymentRemainder(300_000n, "SGD", [100_000n, 199_000n], POLICY).difference).toBeNull();
    expect(invoicePaidState(100_000n, "SGD", [60_000n, 60_000n], POLICY).difference).toMatchObject({ type: "over_allocated", amountMinor: 20_000n });
  });
  it("a manual explanation names every invoice and the rule", () => {
    const t = explainAllocations({ paymentId: "PP-9", paymentAmountMinor: 225_000n, currency: "SGD", ruleId: "M4.split.manual", allocations: [{ orderId: "A-1", amountMinor: 100_000n }, { orderId: "A-2", amountMinor: 125_000n }], bandMinor: 1_125n });
    expect(t).toBe("Payment PP-9 (SGD 2,250.00) covers 2 invoices: A-1 (SGD 1,000.00), A-2 (SGD 1,250.00). Total SGD 2,250.00 matches the payment exactly. Rule M4.split.manual: allocated by a person.");
  });
});
