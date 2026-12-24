/**
 * v4 M1: the shapes of continuous chain ingestion (founder brief §1 and §2). Pure types and one pure rule; no I/O.
 *
 * A stream is one receiving address on one network, with its own cursor, so a wallet added later backfills by itself.
 * A transfer is known by (chain_id, tx_hash, log_index). Amounts are integer base units with the token's decimals; the
 * raw log is kept next to the normalised values, so every number can be traced back to the chain.
 */
export type Hex = `0x${string}`;

/** The log as the node returned it (JSON-safe: whole numbers as decimal text). */
export interface RawTransferLog {
  address: string; topics: readonly string[]; data: string; blockNumber: string; blockHash: string; transactionHash: string; logIndex: number;
}

export interface IngestedTransfer {
  chainId: number; txHash: string; logIndex: number;
  blockNumber: bigint; blockHash: string;
  /** ISO time of the block. */
  timestamp: string;
  tokenContract: string; symbol: string; decimals: number;
  from: string; to: string; amountBaseUnits: bigint;
  raw: RawTransferLog;
}

/**
 * Hex ids (EVM `0x…`, TRON without 0x) do not depend on case, so they are keyed in lower case. A Solana signature is
 * base58, which does (B173): it is kept exactly, or the store would look for a transaction id that is not there.
 */
export const transferKey = (t: Pick<IngestedTransfer, "chainId" | "txHash" | "logIndex">) => `${t.chainId}|${/^(0x)?[0-9a-fA-F]{64}$/.test(t.txHash) ? t.txHash.toLowerCase() : t.txHash}|${t.logIndex}`;

export interface BlockRef { number: bigint; hash: string }

/** Where a stream has got to. `version` goes up by one per saved change, so two workers can never both save. */
export interface StreamState {
  version: number;
  startBlock: bigint;
  /** Every block up to and including this one has been read once. startBlock − 1 before the first read. */
  cursor: bigint;
  /** Every block up to and including this one is final and has been read twice. */
  finalTo: bigint;
  /** Newest first: blocks whose hash we remember, to find where the chain changed. */
  checkpoints: readonly BlockRef[];
  /** The newest block the source reported. */
  head: bigint;
}

/** What goes into the audit trail. Ids, block numbers and counts only. */
export type IngestAudit =
  | { action: "chain_reorg_rolled_back"; fromBlock: string; toBlock: string; transfers: number; finalTransfers: number }
  | { action: "chain_second_read_differs"; fromBlock: string; toBlock: string; added: number; removed: number };

/** One change, saved whole or not at all. */
export interface IngestCommit {
  /** The version this change was computed from; the store refuses it when the stream has moved on. */
  expectVersion: number;
  state: StreamState;
  add: readonly IngestedTransfer[];
  /** Transfers the chain no longer has. Marked, never deleted. */
  rollBack: readonly string[];
  /** Transfers that became final. */
  finalise: readonly string[];
  audit: readonly IngestAudit[];
}

export interface StoredTransfer extends IngestedTransfer { final: boolean; rolledBack: boolean }

/** Storage of one stream (Postgres in production, memory in tests). */
export interface IngestStore {
  load(): Promise<StreamState | null>;
  /** The transfers in this block range that have not been rolled back. */
  active(fromBlock: bigint, toBlock: bigint): Promise<readonly StoredTransfer[]>;
  commit(change: IngestCommit): Promise<void>;
}

/** The saved stream changed since it was loaded (another worker won). Nothing was written; the next run continues. */
export class StreamMovedError extends Error { constructor() { super("the stream moved on while this run was working"); this.name = "StreamMovedError"; } }

/** Where transfers are read from. One adapter per chain family; EVM is `evm-source.ts`. Read-only by construction. */
export interface IngestSource {
  readonly chainId: number;
  /** Where the reads come from, kept with every fact: a host only, never a key. */
  readonly evidence: { source: string; host: string };
  /** Refuses a source that serves another chain. */
  check(): Promise<void>;
  head(): Promise<bigint>;
  /** The newest block the network itself calls final; null when the source cannot say. */
  finalized(): Promise<bigint | null>;
  /** null: the source does not have this block (yet). */
  block(number: bigint): Promise<(BlockRef & { timestampMs: number }) | null>;
  /** Transfers of the configured tokens to `address`. Throws RangeTooLargeError when the source refuses the span. */
  transfers(address: string, fromBlock: bigint, toBlock: bigint): Promise<IngestedTransfer[]>;
}

/** A read that failed after its retries. The message never holds a URL or key. */
export class IngestReadError extends Error { constructor(message: string) { super(message); this.name = "IngestReadError"; } }
export class RangeTooLargeError extends IngestReadError { constructor(message: string) { super(message); this.name = "RangeTooLargeError"; } }

export type IngestFinality = { state: "pending" | "confirmed" | "final"; confirmations: number };

/**
 * pending → confirmed → final. Final is only ever what the second read saved; the count moves with the head. A final
 * transfer never shows fewer than one confirmation, even when the source's head is behind ours.
 */
export function ingestFinality(t: { blockNumber: bigint; final: boolean }, head: bigint, confirmedAt: number): IngestFinality {
  const n = head >= t.blockNumber ? Number(head - t.blockNumber + 1n) : 0;
  if (t.final) return { state: "final", confirmations: Math.max(n, 1) };
  return { state: n >= confirmedAt && n > 0 ? "confirmed" : "pending", confirmations: n };
}
