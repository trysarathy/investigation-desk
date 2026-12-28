import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";

/** B262: one bank credit the Batch page lists under "Bank credits considered" (`batchView` candidates, amounts as exact minor-unit text). */
export interface BatchCreditCsvLine { bankLineId: string; valueDate: string; amountMinor: string; namesBatch: "reference" | "description" | "no"; amountEqualsNet: boolean; chosen: boolean; why: string }

export const BATCH_CREDITS_CSV_HEADER = ["batch", "bank_line", "value_date", "amount", "currency", "names_batch", "amount_equals_net", "chosen", "why"] as const;

const NAMES: Record<BatchCreditCsvLine["namesBatch"], string> = { reference: "By reference", description: "In the description", no: "No" };

/**
 * B262: Batch page "Bank credits considered" "Export CSV": the bank credits on the batch's account and currency the engine
 * considered, in the page's order, with the screen's words ("By reference", "In the description", "No"), the amount as an
 * exact decimal in the batch's own currency (never converted), whether it equals the net, whether it was chosen, and the
 * plain-English reason. Pure: it changes no decision. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function batchCreditsCsvRows(batchId: string, currency: string, credits: readonly BatchCreditCsvLine[]): string[][] {
  const dp = FIAT_DECIMALS[currency as FiatCurrency] ?? 2;
  return [[...BATCH_CREDITS_CSV_HEADER], ...credits.map((c) => [
    batchId, c.bankLineId, c.valueDate, baseUnitsToDecimal(c.amountMinor, dp), currency, NAMES[c.namesBatch] ?? c.namesBatch, c.amountEqualsNet ? "Yes" : "No", c.chosen ? "Chosen" : "", c.why,
  ])];
}
