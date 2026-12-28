/**
 * v4 M3b trade case "Payments > Linked records" "Export CSV" (B265; brief design rules: "Every table supports ... CSV
 * export"). One row per linked record, in the page's order (oldest link first) and words: the kind, the reference, what
 * the record shows (the screen's exact amount text: minor units formatted, never a float or an assumed rate), whether it
 * counts toward the credit and why not. Pure, so the columns are tested without a database. Cells are made safe for a
 * spreadsheet by the caller (draftCell).
 */
export const TRADE_PAYMENTS_CSV_HEADER = ["case_reference", "kind", "record", "shows", "evidence", "counted", "why_not_counted", "note", "linked_utc", "link_id"] as const;

export interface TradePaymentCsvInput { id: string; kind: string; ref: string; amount: string; evidence: string; counted: boolean; reason: string | null; linkedAt: string; note: string | null }

const KIND: Record<string, string> = { payment: "Payment", bank_line: "Bank line", chain_transfer: "Stablecoin transfer" };

export function tradePaymentsCsvRows(reference: string, links: readonly TradePaymentCsvInput[]): string[][] {
  return [[...TRADE_PAYMENTS_CSV_HEADER], ...links.map((p) => [
    reference, KIND[p.kind] ?? p.kind, p.ref, p.amount, p.evidence, p.counted ? "Yes" : "No", p.counted ? "" : p.reason ?? "", p.note ?? "", p.linkedAt, p.id,
  ])];
}
