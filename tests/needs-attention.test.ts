import { describe, expect, it } from "vitest";
import { needsAttention, signedResidual, type AttentionItem } from "@/lib/clearline/merchant/needs-attention";

const item = (over: Partial<AttentionItem>): AttentionItem => ({
  exceptionId: "EX-1", orderId: "BK-1", typeLabel: "Underpaid", status: "open", awaitingApproval: false, owner: "Payment Operations",
  openedAt: "2026-11-20T00:00:00Z", invoiceMinor: "10000", receivedMinor: "9500", residualMinor: "-500", rail: null, ...over,
});
const REF = Date.parse("2026-11-30T12:00:00Z");

describe("signedResidual", () => {
  it("is minus the open balance when short, the overpayment when over, null when it needs a rate", () => {
    expect(signedResidual({ openBalanceMinor: "250", customerOverpaymentMinor: "0" }, false)).toBe("-250");
    expect(signedResidual({ openBalanceMinor: "0", customerOverpaymentMinor: "75" }, false)).toBe("75");
    expect(signedResidual({ openBalanceMinor: "0", customerOverpaymentMinor: "0" }, false)).toBe("0");
    expect(signedResidual({ openBalanceMinor: "0" }, true)).toBeNull();
  });
});

describe("needsAttention", () => {
  it("orders by the largest known residual, unknown amounts last, then the oldest", () => {
    const r = needsAttention([
      item({ exceptionId: "EX-A", residualMinor: "-500" }),
      item({ exceptionId: "EX-B", residualMinor: "900" }),
      item({ exceptionId: "EX-C", residualMinor: null }),
      item({ exceptionId: "EX-D", residualMinor: "-500", openedAt: "2026-11-01T00:00:00Z" }),
    ], REF);
    expect(r.rows.map((x) => x.key)).toEqual(["EX-B", "EX-D", "EX-A", "EX-C"]);
    expect(r.rows.find((x) => x.key === "EX-D")!.ageDays).toBe(29);
  });

  it("caps the rows and keeps the real total", () => {
    const r = needsAttention(Array.from({ length: 11 }, (_, i) => item({ exceptionId: `EX-${i}` })), REF, 8);
    expect(r.rows).toHaveLength(8);
    expect(r.total).toBe(11);
  });

  it("links an exception to its page and a suggested match to its payment, with the right chip", () => {
    const r = needsAttention([
      item({ exceptionId: "EX-9", status: "in_review" }),
      item({ exceptionId: null, orderId: "BK-7", status: "review", typeLabel: "Suggested match" }),
      item({ exceptionId: "EX-8", awaitingApproval: true }),
      item({ exceptionId: "EX-6" }),
    ], REF);
    const by = Object.fromEntries(r.rows.map((x) => [x.key, x]));
    expect(by["EX-9"].href).toBe("/control/merchant/exceptions/EX-9");
    expect(by["EX-9"].chip).toEqual({ kind: "needs_review", label: "Underpaid · in review" });
    expect(by["review:BK-7"].href).toBe("/control/merchant/payments/BK-7");
    expect(by["review:BK-7"].chip.label).toBe("Needs review");
    expect(by["EX-8"].chip.label).toBe("Underpaid · awaiting approval");
    expect(by["EX-6"].chip).toEqual({ kind: "exception", label: "Underpaid" });
  });

  it("is empty when nothing needs a person", () => {
    expect(needsAttention([], REF)).toEqual({ rows: [], total: 0 });
  });
});
