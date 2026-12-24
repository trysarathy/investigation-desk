import { describe, expect, it } from "vitest";
import { merchantFileSlug, PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER, providerMerchantPaymentsCsvRows } from "../src/lib/clearline/merchant/provider-merchant-payments-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B158: provider console > a merchant's payments "Export CSV". Fictional orders only. */
describe("provider merchant payments CSV", () => {
  it("one row per payment in the order given, the screen's explanation words and settled in its own column", () => {
    const [head, ...rows] = providerMerchantPaymentsCsvRows([
      { orderId: "SG-1001", decision: "matched", ruleId: "R1-exact", bankEvidenceLabel: "In a batch", settled: true },
      { orderId: "SG-1002", decision: "matched_with_difference", ruleId: "R2-tolerance", bankEvidenceLabel: "Not in a batch", settled: false },
      { orderId: "SG-1003", decision: "suggested_for_review", ruleId: "R5-review", bankEvidenceLabel: "Held by provider", settled: false },
      { orderId: "SG-1004", decision: "exception", ruleId: "X1-none", bankEvidenceLabel: "Not in a batch", settled: false },
    ]);
    expect(head).toEqual([...PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER]);
    expect(rows.map((r) => r[0])).toEqual(["SG-1001", "SG-1002", "SG-1003", "SG-1004"]);
    expect(rows.map((r) => r[1])).toEqual(["Matched", "Matched with difference", "Suggested for review", "Exception"]);
    expect(rows.map((r) => r[4])).toEqual(["yes", "no", "no", "no"]);
    expect(rows[0]).toEqual(["SG-1001", "Matched", "R1-exact", "In a batch", "yes"]);
  });
  it("an unknown decision keeps its code; formula-looking cells are made safe by draftCell", () => {
    const [, r] = providerMerchantPaymentsCsvRows([{ orderId: "=HYPERLINK(1)", decision: "new_kind", ruleId: "R9", bankEvidenceLabel: "a, b", settled: false }]);
    expect(r[1]).toBe("new_kind");
    expect(draftCell(r[0]).startsWith("=")).toBe(false);
    expect(draftCell(r[3])).toBe('"a, b"');
  });
  it("file names: letters, digits and dashes only, never empty", () => {
    expect(merchantFileSlug("Straits Demo Group (fictional)")).toBe("straits-demo-group");
    expect(merchantFileSlug("Dunehaven / Trading & Co.")).toBe("dunehaven-trading-co");
    expect(merchantFileSlug("(fictional)")).toBe("merchant");
  });
});
