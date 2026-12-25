/** One row of the provider console's "<merchant>: payments" table, as the screen holds it (B158). */
export interface ProviderMerchantPaymentsCsvInput {
  orderId: string;
  decision: string;
  ruleId: string;
  bankEvidenceLabel: string;
  settled: boolean;
}

export const PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER = ["order", "explanation", "rule", "bank_evidence", "settled"] as const;

/** The screen's words for the Explanation chip (the same words as `DecisionChip`). */
export const DECISION_WORDS: Record<string, string> = {
  matched: "Matched", matched_with_difference: "Matched with difference", suggested_for_review: "Suggested for review", exception: "Exception",
};

/**
 * Provider console > a merchant's payments "Export CSV" (B158): one row per payment in the screen's order (by order id),
 * the four columns the table shows, with "settled" in its own column (the screen appends " · settled"). Nothing the table
 * does not show: no amount, no customer, no bank reference, no merchant id. The table exists only under the merchant
 * Admin's full grant, and so does the file. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function providerMerchantPaymentsCsvRows(rows: readonly ProviderMerchantPaymentsCsvInput[]): string[][] {
  return [[...PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER], ...rows.map((p) => [
    p.orderId, DECISION_WORDS[p.decision] ?? p.decision, p.ruleId, p.bankEvidenceLabel, p.settled ? "yes" : "no",
  ])];
}

/** A file name from the merchant's name: lower-case letters, digits and dashes only. */
export function merchantFileSlug(name: string): string {
  return name.toLowerCase().replace(/\(fictional\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "merchant";
}
