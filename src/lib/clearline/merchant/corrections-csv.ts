/** One row of Close > "Month-end sign-off" > corrections of locked months, as `listPeriods` returns it (B257). */
export interface CorrectionCsvInput {
  orderId: string; correctsPeriod: string; correctionPeriod: string; runId: string;
  storedDecision: string | null; storedRuleId: string | null; newDecision: string; newRuleId: string; at: string;
}

export const CORRECTIONS_CSV_HEADER = ["entity", "payment", "corrects_month", "filed_in_month", "decision_kept", "rule_kept", "would_now_be", "rule_now", "run", "filed_at"] as const;

/**
 * Close "Export CSV" of the corrections of locked months (B257; brief "every table supports … CSV export"): one row per
 * correction in the order given (the screen's order, newest first), the decision the locked month keeps and the one a
 * later run would now make, each with its rule, the run that filed it and when. A payment that had no decision says
 * "none", as the screen does. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function correctionsCsvRows(entityId: string, rows: readonly CorrectionCsvInput[]): string[][] {
  return [[...CORRECTIONS_CSV_HEADER], ...rows.map((c) => [
    entityId, c.orderId, c.correctsPeriod, c.correctionPeriod, c.storedDecision ?? "none", c.storedRuleId ?? "", c.newDecision, c.newRuleId, c.runId, c.at,
  ])];
}
