import type { ConnectorRow } from "./overview";

export const OVERVIEW_CONNECTORS_CSV_HEADER = ["entity_id", "month", "source", "type", "wallets", "last_block_or_file", "lag", "confirmation_depth", "events_in_month", "status"] as const;

/**
 * Overview > "Connectors" "Export CSV" (B165): one row per connector in the table's order (chains, then the provider
 * and bank files), the screen's own words for the last block or file, lag, depth and status, and an empty cell where
 * the screen shows "–" for a count it does not have (never a made-up 0). Cells are made safe by the caller (draftCell).
 */
export function overviewConnectorsCsvRows(entityId: string, month: string, rows: readonly ConnectorRow[]): string[][] {
  const n = (x: number | null) => (x === null ? "" : String(x));
  return [[...OVERVIEW_CONNECTORS_CSV_HEADER], ...rows.map((r) => [entityId, month, r.source, r.type, n(r.wallets), r.lastBlock, r.lag, r.depth, n(r.events), r.status])];
}
