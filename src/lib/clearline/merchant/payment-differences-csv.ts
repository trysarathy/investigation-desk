import { NEEDS_RATE_STATUS, differenceNeedsRate, type FiatLedgerLike } from "./fiat-value";

/** One row of a payment's "Differences" table, as the payment page holds it (the current decision's differences, B259). */
export interface PaymentDifferenceCsvInput { id: string; type: string; amountMinor: string; currency: string; reason: string; ruleId: string }

export const PAYMENT_DIFFERENCES_CSV_HEADER = ["payment", "difference", "type", "amount_minor", "currency", "fiat_value_status", "rule", "reason"] as const;

/**
 * Payment page > "Differences" "Export CSV" (B259; brief "every table supports … CSV export"): one row per typed
 * difference of the current decision, in the screen's order. The type as its stored code (the screen shows its name),
 * the amount in minor units as stored. A difference with no fiat value (received in another token, or a token amount
 * while the invoice still needs a rate) has an empty amount and `needs_rate`, never 0 (#173, as every other export).
 * Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function paymentDifferencesCsvRows(orderId: string, rows: readonly PaymentDifferenceCsvInput[], ledger: FiatLedgerLike | null | undefined): string[][] {
  return [[...PAYMENT_DIFFERENCES_CSV_HEADER], ...rows.map((d) => {
    const unknown = differenceNeedsRate(d.type, ledger);
    return [orderId, d.id, d.type, unknown ? "" : String(d.amountMinor), d.currency, unknown ? NEEDS_RATE_STATUS : "", d.ruleId, d.reason];
  })];
}
