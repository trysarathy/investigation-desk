/** One row of Settings > Entities, as the merchant shell holds it (B250). */
export interface EntityCsvInput {
  id: string;
  name: string;
  currency: string;
  ledger: string;
  timezone: string;
  utcOffsetMinutes: number;
  months: readonly string[];
}

export const ENTITIES_CSV_HEADER = ["entity_id", "entity", "books_in", "accounting_system", "day_starts_at", "utc_offset_minutes", "timezone", "months_with_payments", "first_month", "last_month"] as const;

/**
 * Settings > Entities "Export CSV" (B250; brief design rules: every table exports). The table's rows in the screen's
 * order, with the screen's words: the accounting system's name, "00:00 GMT+8" for the day start. The offset is also
 * written in minutes so a spreadsheet can use it. Months are "YYYY-MM" in the entity's own day. Cells are made safe for
 * a spreadsheet by the caller (draftCell).
 */
export function entitiesCsvRows(rows: readonly EntityCsvInput[], words: { ledger: (k: string) => string; offset: (m: number) => string }): string[][] {
  const out: string[][] = [[...ENTITIES_CSV_HEADER]];
  for (const e of rows) {
    const months = [...e.months].sort();
    out.push([e.id, e.name, e.currency, words.ledger(e.ledger), `00:00 ${words.offset(e.utcOffsetMinutes)}`, String(e.utcOffsetMinutes), e.timezone, String(months.length), months[0] ?? "", months.at(-1) ?? ""]);
  }
  return out;
}
