import { rateText } from "./exception-rate";

/** One row of the provider console's Pilot metrics > Per merchant table, as the screen holds it (B156). Aggregates only. */
export interface ProviderPilotCsvInput {
  name: string;
  payments: number;
  autoMatchedPct: number | null;
  reviewed: number;
  reviewedWrong: number;
  exceptionsPer100: number | null;
  exceptionRate: { openExceptions: number; reconciledPayments: number; openBatchNotTied: number };
  medianMinutesToResolve: number | null;
  batches: number;
  batchesTied: number;
  minutesLogged: number;
}

export const PROVIDER_PILOT_CSV_HEADER = [
  "merchant", "payments", "matched_automatically_pct", "reviewed", "reviewed_wrong", "exceptions_per_100_payments",
  "open_exceptions", "reconciled_payments", "batch_not_tied", "median_minutes_to_resolve", "batches", "batches_tied", "minutes_logged",
] as const;

/**
 * Provider console > Pilot metrics > Per merchant "Export CSV" (B156): one row per merchant in the screen's order (by
 * name), the same aggregates the table shows. Where the screen writes "1 of 2" the file gives the two counts in their
 * own columns, so a spreadsheet can add them; where the screen says there is nothing to measure the file says
 * "Not measured" (rates) or leaves the cell empty (no automatic rate without payments, no median before an exception is
 * resolved). The median stays in minutes, never turned into hours. No merchant id, no payment, no reviewer, no
 * customer: the provider sees totals only, and the file never carries more than the table. Cells are made safe for a
 * spreadsheet by the caller (draftCell).
 */
export function providerPilotCsvRows(rows: readonly ProviderPilotCsvInput[]): string[][] {
  return [[...PROVIDER_PILOT_CSV_HEADER], ...rows.map((x) => [
    x.name, String(x.payments), x.autoMatchedPct === null ? "" : String(x.autoMatchedPct), String(x.reviewed), String(x.reviewedWrong),
    rateText(x.exceptionsPer100), String(x.exceptionRate.openExceptions), String(x.exceptionRate.reconciledPayments), String(x.exceptionRate.openBatchNotTied),
    x.medianMinutesToResolve === null ? "" : String(x.medianMinutesToResolve), String(x.batches), String(x.batchesTied), String(x.minutesLogged),
  ])];
}
