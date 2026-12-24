/** One row of the Daily report's "Per entity" table, as the page holds it (B164). */
export interface DailyReportCsvInput {
  entityId: string; entity: string; timezone: string;
  payments: number; settlements: number; settlementsTied: number; settlementsSettled: number; exceptions: number; writeoffsAwaitingApproval: number;
}

export const DAILY_REPORT_CSV_HEADER = ["date", "entity_id", "entity", "merchant_day_timezone", "payments", "settlements", "settlements_tied", "settlements_settled", "open_exceptions", "writeoffs_awaiting_approval"] as const;

/**
 * Daily report > "Per entity" "Export CSV" (B164): one row per entity that has data on the chosen merchant day, in the
 * page's order, with the same counts the table shows ("3 of 4" is split into settlements_tied and settlements). The
 * date is the merchant day (the entity's own clock, as the page's cut-off note says), never converted. Cells are made
 * safe for a spreadsheet by the caller (draftCell).
 */
export function dailyReportCsvRows(date: string, rows: readonly DailyReportCsvInput[]): string[][] {
  return [[...DAILY_REPORT_CSV_HEADER], ...rows.map((r) => [date, r.entityId, r.entity, r.timezone, String(r.payments), String(r.settlements), String(r.settlementsTied), String(r.settlementsSettled), String(r.exceptions), String(r.writeoffsAwaitingApproval)])];
}
