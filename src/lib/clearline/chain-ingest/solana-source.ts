/**
 * v4 M7 part 5: USDC (SPL) transfers on Solana for the continuous reader (founder brief §1, M7), so the same syncStream
 * (cursor, reorg check, second read) follows Solana too. A "block number" here is a Solana SLOT. READ-ONLY: every
 * request passes one list of seven read methods; no send, simulate, airdrop or signing method exists here.
 *
 * Checked on 22 Dec 2026 in Solana's own docs:
 * - https://solana.com/developers/docs/rpc/http/getsignaturesforaddress : newest first, `limit` 1–1,000 (default 1,000),
 *   `before` pages backwards, `commitment` confirmed or finalized; each entry has `slot`, `err` (null on success) and
 *   `blockTime` (may be null).
 * - https://solana.com/docs/rpc/http/getblock : `transactionDetails: "none"` and `rewards: false` give `blockhash` and
 *   `blockTime` only; "If specified block is not confirmed result will be null".
 * - https://solana.com/docs/rpc/http/getblocks : the confirmed blocks between two slots, inclusive (at most 500,000
 *   apart). A slot with no block (skipped) is not in the list; that is how a skipped slot is told apart here, never by
 *   an error code.
 * - USDC's mainnet mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: https://developers.circle.com/stablecoins/usdc-contract-addresses
 * - Mainnet genesis hash 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d: https://docs.getblock.io/api-reference/solana-sol/getgenesishash-solana
 *   (check() refuses a source with any other genesis: devnet and testnet have their own).
 *
 * Solana has no EVM chain id; SOLANA_CHAIN_ID is Clearline's own number for the stream tables (B124).
 * A skipped slot has no block: block() answers it with the hash "skipped:<slot>" and the time of the block before it,
 * so the sync's checks still work; if the confirmed fork later puts a block there, the hash changes and the sync rolls
 * back exactly as it does for any reorg.
 * Transfers are decoded by decodeSplTransfers, the same code as the per-check reader (../merchant/chain/solana.ts), so
 * one transfer is one fact (signature, logIndex) whichever reader saw it first.
 * [ASSUMPTION] Solana reads by account, not by block range: a span read lists the wallet's token-account signatures
 * from the newest backwards until it passes the span, at most `maxSignaturePages` pages (then RangeTooLargeError, and
 * the sync halves the span). In the scheduled pass since B174, behind its own switch, with a cap on pages and on
 * getTransaction reads per span (`maxTransactions`), because a live read of a busy wallet's cost is still to be done (B124).
 */
import { SPL_TOKEN_PROGRAM, decodeSplTransfers, isSolanaAddress, isSolanaSignature } from "../merchant/chain/solana";
import { isObj } from "../merchant/chain/reader-common";
import { type RequestContext, resilientRequest } from "../merchant/chain/resilience";
import type { TokenConfig } from "../merchant/types";
import { type BlockRef, IngestReadError, type IngestSource, type IngestedTransfer, RangeTooLargeError } from "./model";

/** Clearline's own id for Solana mainnet in the stream tables (B124); no EVM chain uses it. */
export const SOLANA_CHAIN_ID = 5_459_788; // "SOL" as three ASCII bytes
export const SOLANA_MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const SOLANA_INGEST_READ_METHODS = ["getGenesisHash", "getSlot", "getBlocks", "getBlock", "getTokenAccountsByOwner", "getSignaturesForAddress", "getTransaction"] as const;
const READ: ReadonlySet<string> = new Set(SOLANA_INGEST_READ_METHODS);
const B58HASH = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** How far back block() looks for the block before a skipped slot (Solana skips a few slots in a row at most, usually). */
const SKIP_LOOKBACK = 1_000n;

export interface SolanaSourceOptions {
  rpcUrl: string; tokens: readonly TokenConfig[]; request: RequestContext; maxSignaturePages?: number; headers?: Record<string, string>;
  /** At most this many getTransaction reads for one span (B174); more becomes RangeTooLargeError, so the sync halves the span. */
  maxTransactions?: number;
}

const slotOf = (v: unknown, what: string): bigint => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new IngestReadError(`${what}: not a slot number`);
  return BigInt(v);
};

export class SolanaIngestSource implements IngestSource {
  readonly chainId = SOLANA_CHAIN_ID;
  readonly evidence: { source: string; host: string };
  private readonly tokens: readonly TokenConfig[];
  private readonly mints: ReadonlySet<string>;
  private readonly maxPages: number;
  private readonly maxTx: number;
  private nextId = 1;

  constructor(private readonly o: SolanaSourceOptions) {
    this.evidence = { source: o.request.source, host: new URL(o.rpcUrl).host };
    this.tokens = o.tokens.filter((t) => t.network === "solana");
    if (this.tokens.length === 0) throw new Error("no token is configured on solana");
    this.mints = new Set(this.tokens.map((t) => t.contract));
    this.maxPages = o.maxSignaturePages ?? 20;
    this.maxTx = o.maxTransactions ?? Number.MAX_SAFE_INTEGER;
  }

  private async rpc(method: string, params: unknown[]): Promise<unknown> {
    if (!READ.has(method)) throw new Error("refused: not a read-only RPC method");
    const { request, rpcUrl } = this.o;
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params });
    const r = await resilientRequest(request, { url: rpcUrl, method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...this.o.headers }, body }, method);
    if (!r.ok) throw new IngestReadError(r.reason);
    let j: { result?: unknown; error?: { code?: number; message?: string } };
    try { j = JSON.parse(r.response.body); } catch { throw new IngestReadError(`${method}: the answer is not JSON`); }
    if (j && typeof j === "object" && j.error) throw new IngestReadError(`${method}: ${request.secrets.redact(String(j.error.message ?? "error")).slice(0, 200)}`);
    if (!j || typeof j !== "object" || !("result" in j)) throw new IngestReadError(`${method}: no result`);
    return j.result;
  }

  async check(): Promise<void> {
    const g = await this.rpc("getGenesisHash", []);
    if (g !== SOLANA_MAINNET_GENESIS) throw new IngestReadError("the configured source is not Solana mainnet (another genesis hash)");
  }

  /** The newest confirmed slot. */
  async head(): Promise<bigint> { return slotOf(await this.rpc("getSlot", [{ commitment: "confirmed" }]), "getSlot"); }

  async finalized(): Promise<bigint | null> { return slotOf(await this.rpc("getSlot", [{ commitment: "finalized" }]), "getSlot"); }

  async block(slot: bigint): Promise<(BlockRef & { timestampMs: number }) | null> {
    if (slot > await this.head()) return null;
    const lo = slot > SKIP_LOOKBACK ? slot - SKIP_LOOKBACK : 0n;
    const list = await this.rpc("getBlocks", [Number(lo), Number(slot), { commitment: "confirmed" }]);
    if (!Array.isArray(list)) throw new IngestReadError("getBlocks: not a list");
    const slots = list.map((x) => slotOf(x, "getBlocks"));
    if (slots.some((s) => s < lo || s > slot)) throw new IngestReadError("getBlocks: the answer holds a slot that was not asked for");
    const produced = slots.length ? slots.reduce((a, b) => (b > a ? b : a)) : null;
    if (produced === null) throw new IngestReadError("the source has no block near this slot; it may keep recent slots only");
    const b = await this.blockAt(produced);
    if (!b) return null;
    return produced === slot ? b : { number: slot, hash: `skipped:${slot}`, timestampMs: b.timestampMs };
  }

  private async blockAt(slot: bigint): Promise<(BlockRef & { timestampMs: number }) | null> {
    const b = await this.rpc("getBlock", [Number(slot), { commitment: "confirmed", encoding: "json", transactionDetails: "none", rewards: false, maxSupportedTransactionVersion: 0 }]);
    if (b === null) return null;
    if (!isObj(b) || typeof b.blockhash !== "string" || !B58HASH.test(b.blockhash)) throw new IngestReadError("getBlock: a block without a blockhash");
    if (typeof b.blockTime !== "number" || !Number.isFinite(b.blockTime)) throw new IngestReadError("getBlock: a block without a time");
    return { number: slot, hash: b.blockhash, timestampMs: b.blockTime * 1000 };
  }

  async transfers(address: string, fromSlot: bigint, toSlot: bigint): Promise<IngestedTransfer[]> {
    if (!isSolanaAddress(address)) throw new Error("not a base58 Solana address");
    const ta = await this.rpc("getTokenAccountsByOwner", [address, { programId: SPL_TOKEN_PROGRAM }, { encoding: "jsonParsed", commitment: "confirmed" }]);
    const value = isObj(ta) && Array.isArray(ta.value) ? ta.value : undefined;
    if (!value) throw new IngestReadError("getTokenAccountsByOwner: not a list");
    const sigs = new Map<string, bigint>(); // signature → slot, oldest first once sorted
    for (const a of value) {
      const pubkey = isObj(a) && typeof a.pubkey === "string" ? a.pubkey : undefined;
      const info = isObj(a) && isObj(a.account) && isObj(a.account.data) && isObj(a.account.data.parsed) && isObj(a.account.data.parsed.info) ? a.account.data.parsed.info : undefined;
      if (!pubkey || !info || typeof info.mint !== "string") throw new IngestReadError("getTokenAccountsByOwner: a token account without pubkey or mint");
      // a look-alike mint's account is never read: it can never hold a configured token
      if (info.owner !== address || !this.mints.has(info.mint)) continue;
      let before: string | undefined;
      for (let page = 0; ; page++) {
        if (page >= this.maxPages) throw new RangeTooLargeError(`more than ${this.maxPages} pages of signatures to reach slot ${fromSlot}`);
        const r = await this.rpc("getSignaturesForAddress", [pubkey, { limit: 1000, commitment: "confirmed", ...(before ? { before } : {}) }]);
        if (!Array.isArray(r)) throw new IngestReadError("getSignaturesForAddress: not a list");
        let passed = false;
        for (const s of r) {
          if (!isObj(s) || typeof s.signature !== "string" || !isSolanaSignature(s.signature)) throw new IngestReadError("getSignaturesForAddress: an entry without a signature");
          const slot = slotOf(s.slot, "getSignaturesForAddress");
          if (slot < fromSlot) { passed = true; continue; }
          if (slot > toSlot || s.err !== null) continue; // a failed transaction is never a payment
          sigs.set(s.signature, slot);
        }
        if (passed || r.length < 1000) break;
        before = (r[r.length - 1] as { signature: string }).signature;
      }
    }
    // a busy wallet's span is cut before any getTransaction is asked, never after part of it was read (B174)
    if (sigs.size > this.maxTx) throw new RangeTooLargeError(`more than ${this.maxTx} transactions between slots ${fromSlot} and ${toSlot}`);
    const blocks = new Map<bigint, BlockRef & { timestampMs: number }>();
    const out: IngestedTransfer[] = [];
    for (const [sig, slot] of [...sigs].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] < b[0] ? -1 : 1))) {
      const x = await this.rpc("getTransaction", [sig, { commitment: "confirmed", encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]);
      if (!isObj(x) || !isObj(x.meta) || !isObj(x.transaction)) throw new IngestReadError("getTransaction: not a transaction");
      if (slotOf(x.slot, "getTransaction") !== slot) throw new IngestReadError("getTransaction: the transaction is in another slot than its signature said");
      if (x.meta.err !== null && x.meta.err !== undefined) continue;
      const mine = decodeSplTransfers(x, this.tokens).filter((d) => d.token && d.to === address);
      if (mine.length === 0) continue;
      let b = blocks.get(slot);
      if (!b) {
        const got = await this.blockAt(slot);
        if (!got) throw new IngestReadError("getBlock: the source does not have the block of a transfer it listed");
        blocks.set(slot, b = got);
      }
      for (const d of mine) {
        if (d.amount === 0n) continue; // a zero transfer is never a payment
        out.push({
          chainId: SOLANA_CHAIN_ID, txHash: sig, logIndex: d.logIndex, blockNumber: slot, blockHash: b.hash, timestamp: new Date(b.timestampMs).toISOString(),
          tokenContract: d.token!.contract, symbol: d.token!.symbol, decimals: d.token!.decimals, from: d.from!, to: address, amountBaseUnits: d.amount,
          // the parsed instruction, kept in the raw-log shape: program-level fields instead of EVM topics
          raw: { address: d.mint!, topics: [d.type, d.source, d.destination], data: d.amount.toString(), blockNumber: slot.toString(), blockHash: b.hash, transactionHash: sig, logIndex: d.logIndex },
        });
      }
    }
    return out;
  }
}
