import { describe, expect, it } from "vitest";
import { BATCH_VALUE_TYPES, closeCockpit, type CockpitException, type CockpitRecord } from "../src/lib/clearline/merchant/close-cockpit";
import { cockpitHeader } from "../src/lib/clearline/merchant/cockpit-header";

// B201: a settlement batch that does not tie is valued by the payments' credits, not by the invoices' open balance (0)
const rec = (orderId: string, over: Partial<CockpitRecord> = {}): CockpitRecord =>
  ({ orderId, decision: "exception", ruleId: "M5.batch.not_tied", openBalanceMinor: "0", closedByPerson: false, ...over });
const ex = (id: string, orderId: string, ruleId: string): CockpitException => ({ id, orderId, ruleId, ownerRole: "Payment Operations" });

describe("closeCockpit: batch-level exceptions are valued by the payment's credit (B201)", () => {
  it("a batch that does not tie shows its payments' credits, each payment once, exact beyond 2^53", () => {
    const big = (2n ** 60n + 7n).toString();
    const c = closeCockpit([rec("A", { creditedMinor: "125000" }), rec("B", { creditedMinor: big })],
      [ex("EX-A", "A", "M5.batch.not_tied"), ex("EX-B", "B", "M5.batch.not_tied")]);
    const g = c.exceptionsByType.find((x) => x.type === "M5.batch.not_tied")!;
    expect(g.label).toBe("Batch does not tie to the bank");
    expect(g.valueMinor).toBe((2n ** 60n + 7n + 125000n).toString());
    expect(g.valueUnknown).toBe(0);
    expect(cockpitHeader("2026-11", c).openValueMinor).toBe(g.valueMinor);
  });

  it("a credit that needs a recorded rate is counted apart, and the invoice stays in its bucket", () => {
    const c = closeCockpit([rec("A", { creditedMinor: null })], [ex("EX-A", "A", "M5.batch.currency_mismatch")]);
    expect(c.exceptionsByType[0]).toMatchObject({ type: "M5.batch.currency_mismatch", valueMinor: "0", valueUnknown: 1 });
    expect(c.orderIds.open).toEqual(["A"]);
    expect(c.orderIds.missing).toEqual([]);
  });

  it("invoice-level exceptions keep the open balance; without a credit the open balance is used as before", () => {
    const c = closeCockpit([rec("U", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: "1240", creditedMinor: "98760" }), rec("S", { ruleId: "M5.evidence.single_use" })],
      [ex("EX-U", "U", "M4.tolerance.underpayment_beyond_band"), ex("EX-S", "S", "M5.evidence.single_use")]);
    expect(c.exceptionsByType.find((x) => x.type === "M4.tolerance.underpayment_beyond_band")!.valueMinor).toBe("1240");
    expect(c.exceptionsByType.find((x) => x.type === "M5.evidence.single_use")!.valueMinor).toBe("0");
  });

  it("covers exactly the batch-level types", () => {
    expect([...BATCH_VALUE_TYPES].sort()).toEqual(["M5.batch.currency_mismatch", "M5.batch.not_tied", "M5.evidence.single_use"]);
  });
});
