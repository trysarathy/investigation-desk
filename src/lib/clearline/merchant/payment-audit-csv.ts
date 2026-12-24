/** One row of a payment's "Audit history" table, as the payment page holds it (B160). */
export interface PaymentAuditCsvInput { seq: number | string; at: string; actor: string; action: string; summary: string }

export const PAYMENT_AUDIT_CSV_HEADER = ["payment", "seq", "at_utc", "who", "action", "what"] as const;

/**
 * Payment page > "Audit history" "Export CSV" (B160): one row per recorded action in the order given (the screen's
 * order, newest first), the time as UTC ISO 8601 (the screen shows it in the entity's time zone), the person's name as
 * the screen writes it ("Clearline" for the system, "A former member" for someone who left), the action code and the
 * screen's words. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function paymentAuditCsvRows(orderId: string, rows: readonly PaymentAuditCsvInput[]): string[][] {
  return [[...PAYMENT_AUDIT_CSV_HEADER], ...rows.map((r) => [orderId, String(r.seq), new Date(r.at).toISOString(), r.actor, r.action, r.summary])];
}
