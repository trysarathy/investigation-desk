import { plainAmount } from "@/lib/clearline/exports/journal-drafts";

/** One row of a payment's "Invoices covered (approved)" table, as the payment allocations page holds it (B162). */
export interface PaymentAllocationCsvInput {
  orderId: string;
  amountMinor: string;
  ruleId: string;
  decisionReason: string | null;
  approvedAt: string | null;
}

export const PAYMENT_ALLOCATIONS_CSV_HEADER = ["payment", "invoice", "currency", "amount", "rule", "approved_at_utc", "approval_reason"] as const;

/**
 * Payment allocations page > "Invoices covered (approved)" "Export CSV" (B162): one row per approved allocation, in the
 * screen's order. The amount as an exact plain decimal from the stored minor units (the screen writes "SGD 1,250.00"),
 * the currency in its own column, the approval time as UTC ISO 8601. Cells are made safe for a spreadsheet by the caller.
 */
export function paymentAllocationsCsvRows(paymentId: string, currency: string, rows: readonly PaymentAllocationCsvInput[]): string[][] {
  const out: string[][] = [[...PAYMENT_ALLOCATIONS_CSV_HEADER]];
  for (const r of rows) out.push([paymentId, r.orderId, currency, plainAmount(BigInt(r.amountMinor), currency), r.ruleId, r.approvedAt ? new Date(r.approvedAt).toISOString() : "", r.decisionReason ?? ""]);
  return out;
}
