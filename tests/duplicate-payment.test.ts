import { describe, expect, it } from "vitest";
import { DUPLICATE_PAYMENT_TYPE, isDuplicatePayment, type DuplicateCheckInput } from "../src/lib/clearline/merchant/duplicate-payment";
import { closeCockpit, exceptionType, exceptionTypeLabel } from "../src/lib/clearline/merchant/close-cockpit";
import { fixAmountMinor, suggestFix } from "../src/lib/clearline/merchant/suggest-fix";
import { typeTone } from "../src/lib/clearline/merchant/exception-queue";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const xfer = (amount: string, token = USDC, network = "base") => ({ network, tokenContract: token, amountBaseUnits: amount });
const rec = (credited: string, received: string) => ({ creditedMinor: credited, receivedBaseUnits: received });
// invoice 1,000.00; the customer sent 1,000 USDC twice, each credited 1,000.00
const twice = (over: Partial<DuplicateCheckInput> = {}): DuplicateCheckInput => ({
  ruleId: "M4.tolerance.overpayment_beyond_band",
  ledger: { invoice: { amountMinor: "100000" } },
  transfers: [xfer("1000000000"), xfer("1000000000")],
  records: [rec("100000", "1000000000"), rec("100000", "1000000000")],
  ...over,
});

describe("isDuplicatePayment (B106)", () => {
  it("two identical transfers, one alone pays the invoice: a duplicate", () => {
    expect(isDuplicatePayment(twice(), 0n)).toBe(true);
    expect(isDuplicatePayment(twice({ ruleId: "M4.tolerance.overpayment" }), 0n)).toBe(true);
  });

  it("three copies are a duplicate too; the token address case does not matter", () => {
    const x = twice({ transfers: [xfer("1000000000"), xfer("1000000000", USDC.toLowerCase()), xfer("1000000000")], records: [rec("100000", "1000000000"), rec("100000", "1000000000"), rec("100000", "1000000000")] });
    expect(isDuplicatePayment(x, 0n)).toBe(true);
  });

  it("one copy must pay the invoice within the tolerance band, no more", () => {
    const x = twice({ records: [rec("99950", "1000000000"), rec("99950", "1000000000")] }); // 0.50 short per copy
    expect(isDuplicatePayment(x, 49n)).toBe(false);
    expect(isDuplicatePayment(x, 50n)).toBe(true);
  });

  it("only overpayment decisions: an underpayment or a match is never called a duplicate", () => {
    for (const ruleId of ["M4.tolerance.underpayment", "M4.match.no_difference", null]) expect(isDuplicatePayment(twice({ ruleId }), 0n), String(ruleId)).toBe(false);
  });

  it("different amounts, tokens or networks are not copies", () => {
    expect(isDuplicatePayment(twice({ transfers: [xfer("1000000000"), xfer("1000000001")] }), 0n)).toBe(false);
    expect(isDuplicatePayment(twice({ transfers: [xfer("1000000000"), xfer("1000000000", "0xdAC17F958D2ee523a2206206994597C13D831ec7")] }), 0n)).toBe(false);
    expect(isDuplicatePayment(twice({ transfers: [xfer("1000000000"), xfer("1000000000", USDC, "ethereum")] }), 0n)).toBe(false);
  });

  it("two copies that together pay the invoice (two halves) are not a duplicate", () => {
    const x = twice({ transfers: [xfer("600000000"), xfer("600000000")], records: [rec("60000", "600000000"), rec("60000", "600000000")] });
    expect(isDuplicatePayment(x, 1000n)).toBe(false);
  });

  it("missing numbers mean no: no band, a copy without a provider record, a token-priced invoice", () => {
    expect(isDuplicatePayment(twice(), null)).toBe(false);
    expect(isDuplicatePayment(twice({ records: [rec("100000", "1000000000")] }), 0n)).toBe(false);
    expect(isDuplicatePayment(twice({ ledger: { invoice: { amountMinor: "100000", price: { token: {}, baseUnits: "1" } } } }), 0n)).toBe(false);
    expect(isDuplicatePayment(twice({ ledger: null }), 0n)).toBe(false);
  });
});

describe("Duplicate payment as an exception type", () => {
  const ex = (duplicate?: boolean, ruleId: string | null = "M4.tolerance.overpayment_beyond_band") => ({ id: "EX-1", orderId: "INV-1", ruleId, ownerRole: "Finance", duplicate });

  it("names the type only when the record is a duplicate and the rule is an overpayment", () => {
    expect(exceptionType(ex(true))).toBe(DUPLICATE_PAYMENT_TYPE);
    expect(exceptionType(ex(false))).toBe("M4.tolerance.overpayment_beyond_band");
    expect(exceptionType(ex(undefined))).toBe("M4.tolerance.overpayment_beyond_band");
    expect(exceptionType(ex(true, "M4.tolerance.underpayment"))).toBe("M4.tolerance.underpayment");
    expect(exceptionTypeLabel(DUPLICATE_PAYMENT_TYPE)).toBe("Duplicate payment");
  });

  it("is grouped on its own on the close cockpit, with the excess as its value", () => {
    const c = closeCockpit(
      [{ orderId: "INV-1", decision: "exception", ruleId: "M4.tolerance.overpayment_beyond_band", openBalanceMinor: "100000", closedByPerson: false },
       { orderId: "INV-2", decision: "exception", ruleId: "M4.tolerance.overpayment_beyond_band", openBalanceMinor: "2500", closedByPerson: false }],
      [ex(true), { ...ex(false), id: "EX-2", orderId: "INV-2" }],
    );
    expect(c.exceptionsByType.map((g) => [g.label, g.count, g.valueMinor])).toEqual([["Overpaid beyond policy", 1, "2500"], ["Duplicate payment", 1, "100000"]]);
  });

  it("suggests refunding the second payment first, and books the excess", () => {
    const f = suggestFix({ type: DUPLICATE_PAYMENT_TYPE, amountMinor: 100_000n, currency: "USD" });
    const first = f.options.find((o) => o.recommended)!;
    expect(first.label).toBe("Refund the second payment");
    expect(first.lines.map((l) => [l.side, l.account, l.amountMinor])).toEqual([["debit", "customer_overpayments", 100_000n], ["credit", "bank", 100_000n]]);
    expect(f.options.map((o) => o.id)).toEqual(["refund_outside", "hold_credit", "leave_open"]);
    expect(fixAmountMinor(DUPLICATE_PAYMENT_TYPE, { openBalanceMinor: "0", customerOverpaymentMinor: "100000" }, false)).toBe(100_000n);
    expect(typeTone(DUPLICATE_PAYMENT_TYPE)).toBe("review");
  });
});
