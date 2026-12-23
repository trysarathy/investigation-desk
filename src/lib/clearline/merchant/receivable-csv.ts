import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";

/** One row of Close > "Confirmed but not settled (receivable from the provider)", as the screen holds it (B151). */
export interface ReceivableCsvInput { batchId: string; orderIds: readonly string[]; creditedMinor: string; reason: string }

export const RECEIVABLE_CSV_HEADER = ["entity", "month", "batch", "currency", "confirmed_by_provider", "payments", "payment_count", "why_open"] as const;

/**
 * Close "Export CSV" of the receivable-from-the-provider table (B151): one row per batch in the order given (the screen's
 * order), the amount the provider confirmed as an exact decimal in the entity's currency (never through a float), the
 * payments joined by a space (as the screen lists them) and their count, and the screen's words for why it is open.
 * "(no settlement batch)" stays as the screen shows it. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function receivableCsvRows(entityId: string, month: string, currency: string, rows: readonly ReceivableCsvInput[]): string[][] {
  const money = (minor: string) => baseUnitsToDecimal(minor, FIAT_DECIMALS[currency as FiatCurrency] ?? 2);
  return [[...RECEIVABLE_CSV_HEADER], ...rows.map((r) => [
    entityId, month, r.batchId, currency, money(r.creditedMinor), r.orderIds.join(" "), String(r.orderIds.length), r.reason,
  ])];
}
