import { describe, expect, it } from "vitest";
import { countPaymentTabs, paymentTabs } from "@/lib/clearline/merchant/payment-tabs";

const rows = [
  { decision: "matched", pendingTransfers: 0 }, { decision: "matched", pendingTransfers: 0 },
  { decision: "matched_with_difference", pendingTransfers: 0 }, { decision: "suggested_for_review", pendingTransfers: 1 },
  { decision: "exception", pendingTransfers: 2 }, { decision: "something_new", pendingTransfers: 0 },
];

describe("payment status tabs (v4 M3b, mockup 02-transactions)", () => {
  it("counts every row once in All and once in its decision; pending counts payments, not transfers", () => {
    const c = countPaymentTabs(rows);
    expect(c.all).toBe(6);
    expect(c.byDecision).toEqual({ matched: 2, matched_with_difference: 1, suggested_for_review: 1, exception: 1 });
    expect(c.pending).toBe(2);
  });
  it("lists the tabs in mockup order with exactly one current tab", () => {
    const c = countPaymentTabs(rows);
    const t = paymentTabs(c, {});
    expect(t.map((x) => x.label)).toEqual(["All", "Matched", "Matched with difference", "Needs review", "Exceptions", "Pending finality"]);
    expect(t.filter((x) => x.current).map((x) => x.id)).toEqual(["all"]);
    expect(paymentTabs(c, { result: "exception" }).filter((x) => x.current).map((x) => x.id)).toEqual(["exception"]);
    expect(paymentTabs(c, { pending: true }).filter((x) => x.current).map((x) => x.id)).toEqual(["pending"]);
  });
  it("an unknown result marks All (never a wrong tab) and each tab sets only its own status", () => {
    const t = paymentTabs(countPaymentTabs(rows), { result: "nope" });
    expect(t.find((x) => x.current)?.id).toBe("all");
    expect(t.find((x) => x.id === "all")?.params).toEqual({});
    expect(t.find((x) => x.id === "suggested_for_review")?.params).toEqual({ result: "suggested_for_review" });
    expect(t.find((x) => x.id === "pending")?.params).toEqual({ pending: "1" });
  });
  it("empty list: every count is 0", () => {
    const t = paymentTabs(countPaymentTabs([]), {});
    expect(t.every((x) => x.count === 0)).toBe(true);
  });
});
