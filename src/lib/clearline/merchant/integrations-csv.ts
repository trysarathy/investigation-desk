import type { ConnectorRow } from "./overview";
import type { LedgerRow } from "./integrations-view";

export const INTEGRATION_SOURCES_CSV_HEADER = ["source", "type", "wallets", "last_block_or_file", "lag", "final_after", "status"] as const;
export const INTEGRATION_LEDGERS_CSV_HEADER = ["system", "status", "organisation", "last_access_renewal_utc", "what_it_does"] as const;

/**
 * Integrations "Data sources" "Export CSV" (B251; brief: every table exports): one row per source in the table's order,
 * the screen's own words. A wallet count the screen shows as "–" is an empty cell, never a made-up 0. Cells are made
 * safe for a spreadsheet by the caller (draftCell).
 */
export function integrationSourcesCsvRows(rows: readonly ConnectorRow[]): string[][] {
  return [[...INTEGRATION_SOURCES_CSV_HEADER], ...rows.map((r) => [r.source, r.type, r.wallets === null ? "" : String(r.wallets), r.lastBlock, r.lag, r.depth, r.status])];
}

/**
 * Integrations "Accounting systems" "Export CSV" (B251): one row per system in the table's order (NetSuite last, "Not
 * built yet"). The renewal time is the stored ISO time in UTC; no organisation or no time is an empty cell.
 */
export function integrationLedgersCsvRows(rows: readonly LedgerRow[]): string[][] {
  return [[...INTEGRATION_LEDGERS_CSV_HEADER], ...rows.map((r) => [r.name, r.status, r.organisation ?? "", r.at ?? "", r.note])];
}
