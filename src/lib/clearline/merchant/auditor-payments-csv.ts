/** One row of the Auditor's "Payments in the period" table, as the screen holds it (B152). */
export interface AuditorPaymentCsvInput {
  orderId: string; entityId: string; months: readonly string[]; decision: string; bankEvidence: string; settled: boolean;
}

export const AUDITOR_PAYMENTS_CSV_HEADER = ["payment", "entity", "months_in_period", "decision", "bank_evidence", "settled"] as const;

/**
 * Audit > "Payments in the period" "Export CSV" (B152): the payments in the order given (the screen's order: payment id),
 * the screen's words (decision with spaces, the short bank-evidence label), only the months of the payment that fall in
 * the granted period (a payment can span two months; the others are outside the Auditor's period and are not shown).
 * Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function auditorPaymentsCsvRows(payments: readonly AuditorPaymentCsvInput[], periodMonths: readonly string[]): string[][] {
  return [[...AUDITOR_PAYMENTS_CSV_HEADER], ...payments.map((p) => [
    p.orderId, p.entityId, p.months.filter((m) => periodMonths.includes(m)).join(" "), p.decision.replace(/_/g, " "), p.bankEvidence, p.settled ? "Settled" : "Not settled",
  ])];
}
