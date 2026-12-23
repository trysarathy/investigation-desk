import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";

/** One row of the Settlement batches table, as the screen holds it (B148). Amounts are exact minor units. */
export interface BatchCsvInput {
  batchId: string; entityId: string | null; providerDay: string; currency: string;
  grossMinor: string; feesMinor: string; refundsMinor: string; netMinor: string;
  tied: boolean; settled: boolean; bankEvidenceLabel: string; bankLineId: string | null;
}

export const BATCHES_CSV_HEADER = [
  "batch", "entity", "provider_day", "currency", "gross", "fees", "refunds", "net", "tied", "settled", "bank_evidence", "bank_line",
] as const;

/**
 * Settlement batches "Export CSV" (B148): the batches in the order given (the screen's order: provider day, then batch id),
 * the four amounts as exact decimals in the batch's own currency (never converted, never rounded through a float), and the
 * screen's words for the bank column ("Tied to the cent" / "Not tied", "Settled" / "Not settled", the evidence label).
 * Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function batchesCsvRows(batches: readonly BatchCsvInput[]): string[][] {
  const money = (minor: string, cur: string) => baseUnitsToDecimal(minor, FIAT_DECIMALS[cur as FiatCurrency] ?? 2);
  return [[...BATCHES_CSV_HEADER], ...batches.map((b) => [
    b.batchId, b.entityId ?? "", b.providerDay, b.currency,
    money(b.grossMinor, b.currency), money(b.feesMinor, b.currency), money(b.refundsMinor, b.currency), money(b.netMinor, b.currency),
    b.tied ? "Tied to the cent" : "Not tied", b.settled ? "Settled" : "Not settled", b.bankEvidenceLabel, b.bankLineId ?? "",
  ])];
}
