import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";

/** One step of a batch's bridge, as the Batch page's table holds it (B149). Amounts are exact minor units. */
export interface BridgeCsvLine { kind: string; label: string; amountMinor: string; orderIds: readonly string[]; differenceType?: string | null; reason: string }

export const BATCH_BRIDGE_CSV_HEADER = ["batch", "step", "step_code", "difference", "amount", "currency", "payments", "why"] as const;

/**
 * Batch bridge "Export CSV" (B149): the bridge's steps in the engine's order (merchant's day to the bank credit), each with
 * the screen's step words, the amount as an exact decimal in the batch's own currency (bigint, never converted), the
 * difference type in the screen's words (`labelOf`), every payment behind the step (" | "-joined, not "N payments") and
 * the plain-English reason. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function batchBridgeCsvRows(batchId: string, currency: string, lines: readonly BridgeCsvLine[], labelOf: (t: string) => string): string[][] {
  const dp = FIAT_DECIMALS[currency as FiatCurrency] ?? 2;
  return [[...BATCH_BRIDGE_CSV_HEADER], ...lines.map((l) => [
    batchId, l.label, l.kind, l.differenceType ? labelOf(l.differenceType) : "", baseUnitsToDecimal(l.amountMinor, dp), currency, l.orderIds.join(" | "), l.reason,
  ])];
}
