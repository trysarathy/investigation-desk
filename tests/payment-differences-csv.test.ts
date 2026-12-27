import { describe, expect, it } from "vitest";
import { PAYMENT_DIFFERENCES_CSV_HEADER, paymentDifferencesCsvRows } from "../src/lib/clearline/merchant/payment-differences-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

describe("Payment differences CSV rows (B259)", () => {
  it("keeps the screen's order, stored codes and minor units", () => {
    const rows = paymentDifferencesCsvRows("BK-1", [
      { id: "d2", type: "partial_payment_open", amountMinor: "-12500", currency: "SGD", reason: "Part of the invoice is still open.", ruleId: "R-PART" },
      { id: "d1", type: "provider_fee", amountMinor: "150", currency: "SGD", reason: "Provider fee.", ruleId: "R-FEE" },
    ], null);
    expect(rows[0]).toEqual([...PAYMENT_DIFFERENCES_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["BK-1", "d2", "partial_payment_open", "-12500", "SGD", "", "R-PART", "Part of the invoice is still open."],
      ["BK-1", "d1", "provider_fee", "150", "SGD", "", "R-FEE", "Provider fee."],
    ]);
  });
  it("a difference with no fiat value has an empty amount and needs_rate, never 0", () => {
    const [, wrongToken, tokenAmount] = paymentDifferencesCsvRows("BK-2", [
      { id: "a", type: "price_token_mismatch", amountMinor: "0", currency: "USD", reason: "Paid in another token.", ruleId: "R1" },
      { id: "b", type: "price_token_amount", amountMinor: "0", currency: "USD", reason: "Token amount differs.", ruleId: "R2" },
    ], { fiatValue: { status: "needs_rate" } });
    expect(wrongToken.slice(3, 6)).toEqual(["", "USD", "needs_rate"]);
    expect(tokenAmount.slice(3, 6)).toEqual(["", "USD", "needs_rate"]);
    // with a recorded rate the token-amount difference has its value
    const [, rated] = paymentDifferencesCsvRows("BK-2", [{ id: "b", type: "price_token_amount", amountMinor: "-300", currency: "USD", reason: "x", ruleId: "R2" }], { fiatValue: { status: "rated" } });
    expect(rated.slice(3, 6)).toEqual(["-300", "USD", ""]);
  });
  it("no differences is the header only; a reason that starts like a formula is made safe by the caller", () => {
    expect(paymentDifferencesCsvRows("BK-1", [], null)).toEqual([[...PAYMENT_DIFFERENCES_CSV_HEADER]]);
    const [, r] = paymentDifferencesCsvRows("BK-1", [{ id: "x", type: "unexplained", amountMinor: "1", currency: "SGD", reason: "=cmd|' /C calc'!A0", ruleId: "R" }], null);
    expect(r.map(draftCell).join(",")).not.toMatch(/,=cmd/);
  });
});
