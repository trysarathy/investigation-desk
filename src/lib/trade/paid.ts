/**
 * Paid status of a trade case against its credit, from the payment records a person linked (bank lines, reconciled
 * payments, stablecoin transfers). Exact minor units only. Clearline reports what the linked records show; it never
 * triggers or releases a payment.
 *
 * Counted: a linked amount in the credit's currency. Not counted (shown, with the reason): an amount in another
 * currency or in token units (a stablecoin transfer is counted through the reconciled payment it belongs to, which
 * carries its value in the invoice currency; never at an assumed rate).
 */
import { toleranceWindow } from "./money";

export interface PaidLine { ref: string; currency: string; amountMinor: bigint | null; countable: boolean; reason: string | null }
export type PaidState = "unpaid" | "partly_paid" | "paid" | "overpaid";
export const PAID_LABELS: Record<PaidState, string> = { unpaid: "Unpaid", partly_paid: "Partly paid", paid: "Paid (within tolerance)", overpaid: "Paid more than the credit allows" };

export interface PaidStatus { state: PaidState; counted: bigint; min: bigint; max: bigint; outstanding: bigint; notCounted: PaidLine[] }

export function paidStatus(lcAmountMinor: bigint, currency: string, plusPct: number, minusPct: number, lines: readonly PaidLine[]): PaidStatus {
  const { min, max } = toleranceWindow(lcAmountMinor, plusPct, minusPct);
  let counted = 0n;
  const notCounted: PaidLine[] = [];
  for (const l of lines) {
    if (l.countable && l.amountMinor !== null && l.currency.toUpperCase() === currency.toUpperCase()) counted += l.amountMinor;
    else notCounted.push({ ...l, reason: l.reason ?? (l.currency.toUpperCase() !== currency.toUpperCase() ? `In ${l.currency}, not the credit's currency ${currency}: not counted.` : "Not counted.") });
  }
  const state: PaidState = counted <= 0n ? "unpaid" : counted < min ? "partly_paid" : counted <= max ? "paid" : "overpaid";
  const outstanding = counted >= min ? 0n : min - (counted > 0n ? counted : 0n);
  return { state, counted, min, max, outstanding, notCounted };
}
