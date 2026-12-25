import { rateText } from "./exception-rate";

/** One row of the provider console's Merchants table, as the screen holds it (B155). Aggregates only, never a payment. */
export interface ProviderMerchantsCsvInput {
  name: string;
  payments: number;
  autoMatchRatePct: number | null;
  exceptionsPer100: number | null;
  exceptionRate: { openBatchNotTied: number; batchNotTiedPer100: number | null };
  oldestOpenExceptionAt: string | null;
  lastIngestionAt: string | null;
  grantScope: "full" | "aggregates";
}

export const PROVIDER_MERCHANTS_CSV_HEADER = [
  "merchant", "payments", "auto_match_rate_pct", "exceptions_per_100_payments", "batch_not_tied", "batch_not_tied_per_100",
  "oldest_open_exception_at", "last_ingestion_at", "access",
] as const;

/** The screen's words for the access chip. */
export const ACCESS_WORDS: Record<ProviderMerchantsCsvInput["grantScope"], string> = { full: "Full access granted", aggregates: "Aggregates only" };

/**
 * Provider console > Merchants "Export CSV" (B155): one row per merchant in the screen's order (by name), the same
 * aggregates the table shows. Rates are written as the screen writes them ("Not measured" when there is nothing to
 * measure; an empty auto-match rate when there are no payments, where the screen shows "—"); times as UTC ISO 8601
 * so a spreadsheet can sort them, empty when there is none. No merchant id, no payment, no order, no customer: the
 * provider sees aggregates unless the merchant's Admin granted more, and the file never carries more than the table.
 * Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function providerMerchantsCsvRows(rows: readonly ProviderMerchantsCsvInput[]): string[][] {
  return [[...PROVIDER_MERCHANTS_CSV_HEADER], ...rows.map((m) => [
    m.name, String(m.payments), m.autoMatchRatePct === null ? "" : String(m.autoMatchRatePct), rateText(m.exceptionsPer100),
    String(m.exceptionRate.openBatchNotTied), rateText(m.exceptionRate.batchNotTiedPer100),
    m.oldestOpenExceptionAt ?? "", m.lastIngestionAt ?? "", ACCESS_WORDS[m.grantScope],
  ])];
}
