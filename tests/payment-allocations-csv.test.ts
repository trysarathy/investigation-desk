import { describe, expect, it } from "vitest";
import { PAYMENT_ALLOCATIONS_CSV_HEADER, paymentAllocationsCsvRows } from "../src/lib/clearline/merchant/payment-allocations-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

describe("Payment allocations CSV rows (B162)", () => {
  it("one row per approved allocation, screen order, exact plain amounts, UTC times", () => {
    const rows = paymentAllocationsCsvRows("PP-1", "SGD", [
      { orderId: "INV-2", amountMinor: "125000", ruleId: "M4.split.sum", decisionReason: "Remittance lists it.", approvedAt: "2026-11-20T18:00:00+08:00" },
      { orderId: "INV-1", amountMinor: "5", ruleId: "M4.split.manual", decisionReason: null, approvedAt: null },
    ]);
    expect(rows[0]).toEqual([...PAYMENT_ALLOCATIONS_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["PP-1", "INV-2", "SGD", "1250.00", "M4.split.sum", "2026-11-20T10:00:00.000Z", "Remittance lists it."],
      ["PP-1", "INV-1", "SGD", "0.05", "M4.split.manual", "", ""],
    ]);
  });
  it("amounts beyond 2^53 stay exact; the payment's own currency is used", () => {
    const [, big] = paymentAllocationsCsvRows("PP-1", "SGD", [{ orderId: "I", amountMinor: "900719925474099312", ruleId: "r", decisionReason: "", approvedAt: null }]);
    expect(big[3]).toBe("9007199254740993.12");
    const [, aed] = paymentAllocationsCsvRows("PP-1", "AED", [{ orderId: "I", amountMinor: "1500", ruleId: "r", decisionReason: "", approvedAt: null }]);
    expect(aed.slice(2, 4)).toEqual(["AED", "15.00"]);
  });
  it("no approved allocation is the header only; a reason that starts like a formula is made safe by the caller", () => {
    expect(paymentAllocationsCsvRows("PP-1", "SGD", [])).toEqual([[...PAYMENT_ALLOCATIONS_CSV_HEADER]]);
    const [, r] = paymentAllocationsCsvRows("PP-1", "SGD", [{ orderId: "=cmd", amountMinor: "100", ruleId: "r", decisionReason: "+1, \"ok\"", approvedAt: null }]);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/,=cmd/);
    expect(line).not.toMatch(/,\+1/);
  });
});
