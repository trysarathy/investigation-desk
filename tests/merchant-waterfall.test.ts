import { describe, expect, it } from "vitest";
import { waterfallFromMatch } from "@/lib/clearline/merchant/waterfall";
import { waterfallModel } from "@/components/ui/waterfall";

const ledger = (inv: string | null, credited: string) => ({ invoice: { amountMinor: inv, currency: "SGD" }, creditedMinor: credited });

describe("waterfallFromMatch (merchant engine: where the money went)", () => {
  it("an underpayment is the signed residual, not a step, and outside a small band", () => {
    const w = waterfallFromMatch(ledger("270000", "237600"), [{ type: "underpayment", amountMinor: "-32400", currency: "SGD" }], 1350n, 2)!;
    expect(w.steps).toEqual([]);
    const m = waterfallModel(w);
    expect(m.residual).toBe("-324.00");
    expect(m.withinTolerance).toBe(false);
  });
  it("a sender-side fee is a network-fee step and explains the gap (residual 0)", () => {
    const w = waterfallFromMatch(ledger("135000", "134500"), [{ type: "sender_side_fee", amountMinor: "-500", currency: "SGD" }], 675n, 2)!;
    expect(w.steps.map((s) => s.kind)).toEqual(["network_fee"]);
    expect(waterfallModel(w).residualMinor).toBe(0n);
  });
  it("fee and FX steps keep their order; other currencies are not mixed in", () => {
    const w = waterfallFromMatch(ledger("100000", "98000"), [
      { type: "provider_fee", amountMinor: "-1000", currency: "SGD" }, { type: "rate_difference", amountMinor: "-1000", currency: "SGD" },
      { type: "provider_fee", amountMinor: "-5", currency: "USD" },
    ], 500n, 2)!;
    expect(w.steps.map((s) => s.kind)).toEqual(["provider_fee", "fx"]);
    expect(waterfallModel(w).expected).toBe("980.00");
  });
  it("no fiat waterfall without a rate (never 0)", () => {
    expect(waterfallFromMatch(ledger(null, "0"), [], 0n, 2)).toBeNull();
    expect(waterfallFromMatch(ledger("1000", "1000"), [], 0n, 2, true)).toBeNull();
  });
});
