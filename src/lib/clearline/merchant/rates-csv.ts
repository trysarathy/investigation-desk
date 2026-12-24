/** One row of Settings > "Recorded exchange rates", as `ratesView(ctx).recorded` holds it (B163). */
export interface RateCsvInput {
  pair: string;
  rate: string;
  source: string;
  observedAt: string;
  entityId: string | null;
}

export const RATES_CSV_HEADER = ["observed_at_utc", "token", "currency", "rate", "source", "entity_id", "entity"] as const;

/**
 * Settings > Exchange rates > "Recorded exchange rates" "Export CSV" (B163): the table's rows in the screen's order
 * (newest first), the rate exactly as recorded (a decimal string, never a float), the time as UTC ISO 8601, and
 * "All entities" where the screen says it. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function ratesCsvRows(rows: readonly RateCsvInput[], entityName: (id: string) => string | undefined): string[][] {
  const out: string[][] = [[...RATES_CSV_HEADER]];
  for (const r of rows) {
    const [token = "", currency = ""] = r.pair.split("/");
    out.push([new Date(r.observedAt).toISOString(), token, currency, r.rate, r.source, r.entityId ?? "", r.entityId === null ? "All entities" : entityName(r.entityId) ?? r.entityId]);
  }
  return out;
}
