import { baseUnitsToDecimal } from "./transactions-csv";

/**
 * v4 M1 (B240): how the Wallets "Custodian" tab shows a stored custodian or exchange movement (B239). Amounts are exact
 * decimal text from base units (never a float); the direction is in words; a missing network or hash stays missing.
 */
export interface OffchainStored { entityId: string; kind: string; source: string; externalId: string; account: string; direction: string; symbol: string; decimals: number; amountBaseUnits: string; network: string | null; txHash: string | null; counterparty: string | null; occurredAt: string }
export interface OffchainLine { key: string; entityId: string; kind: "Custodian" | "Exchange"; source: string; account: string; externalId: string; direction: "Received" | "Sent"; amount: string; symbol: string; network: string | null; txHash: string | null; counterparty: string | null; occurredAt: string }

export const OFFCHAIN_TAB_LABEL = "Custodian";

export function offchainLines(rows: readonly OffchainStored[]): OffchainLine[] {
  return rows.map((r) => ({
    key: `${r.kind}:${r.source}:${r.externalId}`, entityId: r.entityId, kind: r.kind === "exchange" ? "Exchange" : "Custodian", source: r.source, account: r.account,
    externalId: r.externalId, direction: r.direction === "out" ? "Sent" : "Received", amount: baseUnitsToDecimal(r.amountBaseUnits, r.decimals), symbol: r.symbol,
    network: r.network, txHash: r.txHash, counterparty: r.counterparty, occurredAt: r.occurredAt,
  }));
}

/** B240: the Custodian tab's "Export CSV", the same rows as on screen, amounts exact. */
export const OFFCHAIN_CSV_HEADER = ["time_utc", "kind", "account_name", "account", "their_id", "direction", "amount", "token", "network", "tx_hash", "counterparty", "entity"];
export function offchainCsvRows(lines: readonly OffchainLine[]): string[][] {
  return [OFFCHAIN_CSV_HEADER, ...lines.map((l) => [l.occurredAt, l.kind, l.source, l.account, l.externalId, l.direction, l.amount, l.symbol, l.network ?? "", l.txHash ?? "", l.counterparty ?? "", l.entityId])];
}
