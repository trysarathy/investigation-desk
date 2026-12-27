import { baseUnitsToDecimal } from "./transactions-csv";

/**
 * v4 M1 (B240): how the Wallets "Custodian" tab shows a stored custodian or exchange movement (B239). Amounts are exact
 * decimal text from base units (never a float); the direction is in words; a missing network or hash stays missing.
 */
export interface OffchainStored { entityId: string; kind: string; source: string; externalId: string; account: string; direction: string; symbol: string; decimals: number; amountBaseUnits: string; network: string | null; txHash: string | null; counterparty: string | null; occurredAt: string }
export interface OffchainLine { key: string; entityId: string; kind: "Custodian" | "Exchange"; source: string; account: string; externalId: string; direction: "Received" | "Sent"; amount: string; symbol: string; network: string | null; txHash: string | null; counterparty: string | null; occurredAt: string; onChain: OnChainState }

export const OFFCHAIN_TAB_LABEL = "Custodian";

export function offchainLines(rows: readonly OffchainStored[], facts: readonly ChainFactSeen[] = []): OffchainLine[] {
  return rows.map((r) => ({
    key: `${r.kind}:${r.source}:${r.externalId}`, entityId: r.entityId, kind: r.kind === "exchange" ? "Exchange" : "Custodian", source: r.source, account: r.account,
    externalId: r.externalId, direction: r.direction === "out" ? "Sent" : "Received", amount: baseUnitsToDecimal(r.amountBaseUnits, r.decimals), symbol: r.symbol,
    network: r.network, txHash: r.txHash, counterparty: r.counterparty, occurredAt: r.occurredAt, onChain: onChainState(r, r, facts),
  }));
}

/** B240: the Custodian tab's "Export CSV", the same rows as on screen, amounts exact. */
export const OFFCHAIN_CSV_HEADER = ["time_utc", "kind", "account_name", "account", "their_id", "direction", "amount", "token", "network", "tx_hash", "on_chain", "counterparty", "entity"];
export function offchainCsvRows(lines: readonly OffchainLine[]): string[][] {
  return [OFFCHAIN_CSV_HEADER, ...lines.map((l) => [l.occurredAt, l.kind, l.source, l.account, l.externalId, l.direction, l.amount, l.symbol, l.network ?? "", l.txHash ?? "", ON_CHAIN_WORDS[l.onChain], l.counterparty ?? "", l.entityId])];
}

/**
 * v4 M1 (B241): does the chain show what the custodian's or exchange's file says? A movement is compared with the chain
 * facts Clearline itself read (never a provider's claim) by network and transaction hash, then by exact amount (scaled to
 * the larger number of decimals, so 6 and 18 decimals compare exactly). The file names no wallet address, so the
 * direction is not compared and the words say only "same hash and amount". Read-only: nothing is matched or changed.
 */
export interface ChainFactSeen { network: string; txHash: string; amountBaseUnits: string; decimals: number; finalised: boolean }
export type OnChainState = "final" | "not_final" | "amount_differs" | "not_seen" | "no_hash";
export const ON_CHAIN_WORDS: Readonly<Record<OnChainState, string>> = {
  final: "On chain, final",
  not_final: "On chain, not final yet",
  amount_differs: "On chain, amount differs",
  not_seen: "Not seen on chain",
  no_hash: "No hash in the file",
};
export const ON_CHAIN_HELP: Readonly<Record<OnChainState, string>> = {
  final: "A transfer Clearline read on this network has the same hash and the same amount, and it is final.",
  not_final: "A transfer Clearline read has the same hash and amount, but it is not final yet.",
  amount_differs: "Clearline read this transaction, but no transfer in it has this amount. Check the file and the transaction.",
  not_seen: "Clearline has not read this transaction. It may go to or from a wallet Clearline does not watch.",
  no_hash: "The file gives no network and transaction hash, so there is nothing to look up on chain.",
};

/** One key per transaction: EVM and TRON hashes are hex, compared without case or a 0x; a Solana signature is base58, compared exactly. */
export function chainHashKey(network: string, txHash: string): string {
  const h = txHash.trim();
  return `${network}|${network === "solana" ? h : h.toLowerCase().replace(/^0x/, "")}`;
}

function sameAmount(a: string, ad: number, b: string, bd: number): boolean {
  const d = Math.max(ad, bd);
  return BigInt(a) * 10n ** BigInt(d - ad) === BigInt(b) * 10n ** BigInt(d - bd);
}

export function onChainState(line: Pick<OffchainLine, "network" | "txHash">, stored: Pick<OffchainStored, "amountBaseUnits" | "decimals">, facts: readonly ChainFactSeen[]): OnChainState {
  if (!line.network || !line.txHash) return "no_hash";
  const key = chainHashKey(line.network, line.txHash);
  const same = facts.filter((f) => chainHashKey(f.network, f.txHash) === key);
  if (!same.length) return "not_seen";
  const equal = same.filter((f) => sameAmount(f.amountBaseUnits, f.decimals, stored.amountBaseUnits, stored.decimals));
  if (!equal.length) return "amount_differs";
  return equal.some((f) => f.finalised) ? "final" : "not_final";
}

/**
 * v4 M1 (B244): when the chain shows a movement's transaction (final, not final yet, or with another amount), the
 * Custodian tab links to Transactions searched by that hash, so the controller sees the payment Clearline read and how
 * it was matched. The search is the hash without a 0x (EVM and TRON), which finds it however either side wrote it; a
 * Solana signature is kept exactly. No link when the chain does not show it: there would be nothing to find.
 */
export function offchainTransactionsHref(line: Pick<OffchainLine, "network" | "txHash" | "onChain">): string | null {
  if (!line.network || !line.txHash || line.onChain === "not_seen" || line.onChain === "no_hash") return null;
  const search = chainHashKey(line.network, line.txHash).slice(line.network.length + 1);
  return search ? `/control/merchant/payments?search=${encodeURIComponent(search)}` : null;
}
