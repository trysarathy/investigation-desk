import { describe, expect, it } from "vitest";
import { TX_TABS, matchSteps, txCloseHref, txPanelHref, txRowAnchor, txTabOf } from "@/lib/clearline/merchant/tx-panel";

describe("Transactions detail panel links (v4 M3b, mockup 03)", () => {
  it("has the mockup's tabs in order and opens on Lineage, also for an unknown tab", () => {
    expect(TX_TABS.map((t) => t.label)).toEqual(["Details", "Lineage", "Match", "Activity", "Raw"]);
    expect(txTabOf(undefined)).toBe("lineage");
    expect(txTabOf("nope")).toBe("lineage");
    expect(txTabOf("raw")).toBe("raw");
  });
  it("opens with every filter and the page kept, landing on the same row", () => {
    expect(txPanelHref({ result: "exception", page: "2" }, "BK-1")).toBe("/control/merchant/payments?result=exception&page=2&open=BK-1#tx-BK-1");
  });
  it("switches the payment and the tab instead of adding a second one", () => {
    expect(txPanelHref({ open: "BK-1", tab: "raw", token: ["USDC", "USDT"] }, "BK-2", "match")).toBe("/control/merchant/payments?token=USDC&open=BK-2&tab=match#tx-BK-2");
  });
  it("closes back to the list with only the panel's own parameters dropped", () => {
    expect(txCloseHref({ open: "BK-1", tab: "raw", search: "a b" }, "BK-1")).toBe("/control/merchant/payments?search=a+b#tx-BK-1");
    expect(txCloseHref({ open: "BK-1" }, "BK-1")).toBe("/control/merchant/payments#tx-BK-1");
  });
  it("escapes an order id in the link and keeps the anchor a safe id", () => {
    expect(txPanelHref({}, "A&open=B/1")).toBe("/control/merchant/payments?open=A%26open%3DB%2F1#tx-A_open_B_1");
    expect(txRowAnchor('x"><b')).toMatch(/^tx-[A-Za-z0-9_-]+$/);
  });
  it("lists only what the engine recorded, passed, failed or noted", () => {
    expect(matchSteps([{ outcome: "pass", detail: "Identity" }, { outcome: "fail", detail: "Short" }, { outcome: "skip", detail: "n/a" }, { outcome: "pass", detail: "" }]))
      .toEqual([{ sign: "+", word: "Passed", text: "Identity" }, { sign: "−", word: "Failed", text: "Short" }, { sign: "·", word: "Note", text: "n/a" }]);
  });
});

describe("B223 panel title names the payer only for a match", () => {
  it("says who paid when the engine matched and a source names the customer", async () => {
    const { titleTail, panelNamesPayer } = await import("@/lib/clearline/merchant/tx-panel");
    expect(titleTail("Lumen Retail", "INV-20481", "matched_with_difference")).toBe("from Lumen Retail");
    expect(titleTail("  Harbor & Co ", "INV-1", "matched")).toBe("from Harbor & Co");
    expect(panelNamesPayer("Lumen Retail", "matched")).toBe(true);
  });
  it("keeps naming the invoice when the customer is unknown or the match is not made", async () => {
    const { titleTail, panelNamesPayer } = await import("@/lib/clearline/merchant/tx-panel");
    expect(titleTail(null, "INV-1", "matched")).toBe("for INV-1");
    expect(titleTail("  ", "INV-1", "matched")).toBe("for INV-1");
    expect(titleTail("Lumen Retail", "INV-1", "suggested_for_review")).toBe("for INV-1");
    expect(titleTail("Lumen Retail", "INV-1", "exception")).toBe("for INV-1");
    expect(panelNamesPayer("Lumen Retail", "exception")).toBe(false);
  });
});
