/**
 * v4 M7 part 4: TRC-20 Transfer logs of TRON for the continuous reader (founder brief §1, M7), through TRON's own
 * Ethereum-style JSON-RPC, so the same syncStream (cursor, reorg check, second read) follows TRON too. READ-ONLY: every
 * request passes one list of four read methods or is the one transaction query below; neither can broadcast.
 *
 * Checked on 22 Dec 2026 in TRON's own docs:
 * - https://tronprotocol.github.io/documentation-en/api/json-rpc/ : java-tron serves `/jsonrpc`; block queries accept
 *   `latest` / `earliest` / `finalized` (not `pending` or `safe`); log filters take 20-byte hex addresses (no `41`
 *   prefix, never base58 `T…`); there is no method that sends a transaction.
 * - https://tronprotocol.github.io/documentation-en/api/json-rpc/filter/eth_getLogs/ : at most 5,000 blocks per call by
 *   default (`maxBlockRange`, "exceed max block range"), hosted gateways may differ, too many results is error -32005.
 *   So the span is never fixed here either: a refusal becomes RangeTooLargeError and sync.ts halves the span.
 * - Mainnet chain id 0x2b6653dc (728126428): https://docs.getblock.io/api-reference/tron-trx/tron-json-rpc-api/eth_chainid-tron
 *   (TRON's page says it is the last 4 bytes of the genesis block hash; check() refuses any other answer).
 *
 * Kept the same as the per-check reader (../merchant/chain/tron.ts), so one transfer is one fact whichever reader saw
 * it first: the transaction id is 64 lowercase hex WITHOUT 0x, addresses are base58 `T…`, and `logIndex` is the log's
 * place in its own transaction (the per-check reader counts wallet/gettransactioninfobyid's `log` list). eth_getLogs
 * gives a block-wide index, so each transaction is read once from that same `wallet/gettransactioninfobyid` on the
 * same host, and the log is found in its `log` list by content (contract, topics, amount): the place no longer rests
 * on the receipt's order matching that list (B170; B122 had it as an [ASSUMPTION]). Two identical logs in one
 * transaction are told apart by their order; swapping them would give the same facts. The block-wide index stays in `raw`.
 * Checked 24 Dec 2026, https://tronprotocol.github.io/documentation-en/api/http/block-and-tx-query/gettransactioninfobyid/ :
 * POST `/wallet/gettransactioninfobyid` with `value` = transaction id; answers `id`, `blockNumber`, `blockTimeStamp` (ms),
 * `receipt.result` SUCCESS or FAILED (parse `log` only on success), and `log` as `{address (20-byte hex, no 0x), topics
 * (32-byte hex), data}`. It is a query: it changes nothing on chain.
 */
import { tronBase58ToHex20, tronHexToBase58 } from "../merchant/chain/base58";
import { TRANSFER_TOPIC } from "../merchant/chain/reader-common";
import { type RequestContext, resilientRequest } from "../merchant/chain/resilience";
import type { TokenConfig } from "../merchant/types";
import { type BlockRef, IngestReadError, type IngestSource, type IngestedTransfer, RangeTooLargeError } from "./model";

export const TRON_CHAIN_ID = 728126428;
const READ_METHODS: ReadonlySet<string> = new Set(["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_getLogs"]);
/** The one TRON HTTP query this source makes besides JSON-RPC. */
const TX_INFO_PATH = "/wallet/gettransactioninfobyid";
const SPAN_REFUSED = /max block range|range|too many|too large|limit exceeded|more than|response size/i;
const QTY = /^0x[0-9a-f]+$/i, HASH = /^0x[0-9a-f]{64}$/i;

export interface TronSourceOptions { rpcUrl: string; tokens: readonly TokenConfig[]; request: RequestContext; headers?: Record<string, string> }

type Log = { address: string; topics: string[]; data: string; blockNumber: string; blockHash: string; transactionHash: string; logIndex: string; removed?: boolean };

const qty = (v: unknown, what: string): bigint => { if (typeof v !== "string" || !QTY.test(v)) throw new IngestReadError(`${what}: not a number`); return BigInt(v); };
const hex20 = (a: string) => a.toLowerCase().replace(/^0x/, "").replace(/^41(?=[0-9a-f]{40}$)/, "");

export class TronIngestSource implements IngestSource {
  readonly chainId = TRON_CHAIN_ID;
  readonly evidence: { source: string; host: string };
  /** 20-byte hex (no 0x, no 41) → token. */
  private readonly tokens: ReadonlyMap<string, TokenConfig>;
  private nextId = 1;

  constructor(private readonly o: TronSourceOptions) {
    this.evidence = { source: o.request.source, host: new URL(o.rpcUrl).host };
    this.tokens = new Map(o.tokens.filter((t) => t.network === "tron").map((t) => [tronBase58ToHex20(t.contract), t]));
    if (this.tokens.size === 0) throw new Error("no token is configured on tron");
  }

  private async rpc(method: string, params: unknown[]): Promise<unknown> {
    if (!READ_METHODS.has(method)) throw new Error("refused: not a read-only RPC method");
    const { request, rpcUrl } = this.o;
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params });
    const r = await resilientRequest(request, { url: rpcUrl, method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...this.o.headers }, body }, method);
    if (!r.ok) throw method === "eth_getLogs" && (r.status === 400 || r.status === 413) ? new RangeTooLargeError(r.reason) : new IngestReadError(r.reason);
    let j: { result?: unknown; error?: { code?: number; message?: string } };
    try { j = JSON.parse(r.response.body); } catch { throw new IngestReadError(`${method}: the answer is not JSON`); }
    if (j && typeof j === "object" && j.error) {
      const said = request.secrets.redact(String(j.error.message ?? "error")).slice(0, 200);
      throw method === "eth_getLogs" && (j.error.code === -32005 || SPAN_REFUSED.test(said)) ? new RangeTooLargeError(`${method}: ${said}`) : new IngestReadError(`${method}: ${said}`);
    }
    if (!j || typeof j !== "object" || !("result" in j)) throw new IngestReadError(`${method}: no result`);
    return j.result;
  }

  async check(): Promise<void> {
    const id = qty(await this.rpc("eth_chainId", []), "eth_chainId");
    if (id !== BigInt(TRON_CHAIN_ID)) throw new IngestReadError(`the configured source serves chain ${id}, not tron (${TRON_CHAIN_ID})`);
  }

  async head(): Promise<bigint> { return qty(await this.rpc("eth_blockNumber", []), "eth_blockNumber"); }

  async finalized(): Promise<bigint | null> { return (await this.blockAt("finalized"))?.number ?? null; }

  block(number: bigint) { return this.blockAt(number); }

  private async blockAt(at: bigint | "finalized"): Promise<(BlockRef & { timestampMs: number }) | null> {
    const b = await this.rpc("eth_getBlockByNumber", [at === "finalized" ? at : `0x${at.toString(16)}`, false]);
    if (b === null) return null;
    if (!b || typeof b !== "object") throw new IngestReadError("eth_getBlockByNumber: not a block");
    const x = b as { number?: unknown; hash?: unknown; timestamp?: unknown };
    if (typeof x.hash !== "string" || !HASH.test(x.hash)) throw new IngestReadError("eth_getBlockByNumber: a block without a number or hash");
    const number = qty(x.number, "eth_getBlockByNumber");
    if (at !== "finalized" && number !== at) throw new IngestReadError("eth_getBlockByNumber: the answer is another block");
    // seconds, as Ethereum; a node that answers in milliseconds is read as such (no TRON block is from before 2018)
    const t = Number(qty(x.timestamp, "eth_getBlockByNumber"));
    return { number, hash: x.hash.toLowerCase(), timestampMs: t > 1e11 ? t : t * 1000 };
  }

  async transfers(address: string, fromBlock: bigint, toBlock: bigint): Promise<IngestedTransfer[]> {
    const toHex = tronBase58ToHex20(address); // throws on anything but a TRON mainnet address
    const logs = await this.rpc("eth_getLogs", [{
      fromBlock: `0x${fromBlock.toString(16)}`, toBlock: `0x${toBlock.toString(16)}`,
      address: [...this.tokens.keys()].map((k) => `0x${k}`), topics: [TRANSFER_TOPIC, null, `0x${toHex.padStart(64, "0")}`],
    }]);
    if (!Array.isArray(logs)) throw new IngestReadError("eth_getLogs: not a list");
    const times = new Map<string, string>(), places = new Map<string, { logs: string[]; used: Set<number> }>();
    const out: IngestedTransfer[] = [];
    for (const l of logs as Log[]) {
      const token = typeof l?.address === "string" ? this.tokens.get(hex20(l.address)) : undefined;
      const topics = Array.isArray(l?.topics) ? l.topics.map((x) => String(x).toLowerCase()) : [];
      const blockNumber = qty(l?.blockNumber, "eth_getLogs");
      // the filter asked for exactly this; a source that answers with anything else is not trusted
      if (!token || l.removed || topics.length !== 3 || topics[0] !== TRANSFER_TOPIC || hex20(topics[2].slice(-40)) !== toHex || !/^0{24}/.test(topics[2].slice(2))
        || blockNumber < fromBlock || blockNumber > toBlock || !HASH.test(l.blockHash) || !HASH.test(l.transactionHash)) {
        throw new IngestReadError("eth_getLogs: the answer holds a log that was not asked for");
      }
      const data = String(l.data ?? "").replace(/^0x/, "");
      if (!/^[0-9a-f]{64}$/i.test(data)) throw new IngestReadError("eth_getLogs: a Transfer without an amount");
      const amount = BigInt(`0x${data}`);
      if (amount === 0n) continue; // anyone can write a zero transfer from any address: it is never a payment
      const blockHash = l.blockHash.toLowerCase(), txHash = l.transactionHash.toLowerCase();
      let timestamp = times.get(blockHash);
      if (!timestamp) {
        const b = await this.blockAt(blockNumber);
        if (!b || b.hash !== blockHash) throw new IngestReadError("eth_getLogs: a log's block is not the block now at that height");
        times.set(blockHash, timestamp = new Date(b.timestampMs).toISOString());
      }
      let place = places.get(txHash);
      if (!place) places.set(txHash, place = { logs: await this.txInfoLogs(txHash, blockNumber), used: new Set() });
      const key = logKey(l.address, l.topics, l.data);
      const logIndex = place.logs.findIndex((k, i) => k === key && !place!.used.has(i));
      if (logIndex < 0) throw new IngestReadError("wallet/gettransactioninfobyid: the transaction does not hold the log");
      place.used.add(logIndex);
      out.push({
        chainId: TRON_CHAIN_ID, txHash: txHash.slice(2), logIndex, blockNumber, blockHash, timestamp,
        tokenContract: token.contract, symbol: token.symbol, decimals: token.decimals, from: tronHexToBase58(topics[1]), to: address, amountBaseUnits: amount,
        raw: { address: l.address, topics: [...l.topics], data: l.data, blockNumber: blockNumber.toString(), blockHash: l.blockHash, transactionHash: l.transactionHash, logIndex: Number(qty(l.logIndex, "eth_getLogs")) },
      });
    }
    return out;
  }

  /** The transaction's logs, each as a content key, in the order of its `log` list. A failed transaction is never a payment. */
  private async txInfoLogs(txHash: string, blockNumber: bigint): Promise<string[]> {
    const { request, rpcUrl } = this.o, id = txHash.replace(/^0x/, "");
    const url = new URL(TX_INFO_PATH, rpcUrl).toString();
    const r = await resilientRequest(request, { url, method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...this.o.headers }, body: JSON.stringify({ value: id }) }, "wallet/gettransactioninfobyid");
    if (!r.ok) throw new IngestReadError(r.reason);
    let x: { id?: unknown; blockNumber?: unknown; receipt?: { result?: unknown }; log?: unknown };
    try { x = JSON.parse(r.response.body); } catch { throw new IngestReadError("wallet/gettransactioninfobyid: the answer is not JSON"); }
    if (!x || typeof x !== "object" || String(x.id ?? "").toLowerCase() !== id) throw new IngestReadError("wallet/gettransactioninfobyid: no such transaction");
    if (typeof x.blockNumber !== "number" || BigInt(x.blockNumber) !== blockNumber) throw new IngestReadError("wallet/gettransactioninfobyid: the transaction is in another block");
    if (x.receipt?.result !== "SUCCESS") throw new IngestReadError("wallet/gettransactioninfobyid: a log from a transaction that did not succeed");
    if (!Array.isArray(x.log)) throw new IngestReadError("wallet/gettransactioninfobyid: no logs");
    return (x.log as { address?: unknown; topics?: unknown; data?: unknown }[]).map((g) => logKey(g?.address, g?.topics, g?.data));
  }
}

/** One log by its content, the same whether it came from eth_getLogs (0x…) or gettransactioninfobyid (no 0x, no 41). */
function logKey(address: unknown, topics: unknown, data: unknown): string {
  const t = Array.isArray(topics) ? topics.map((x) => String(x).toLowerCase().replace(/^0x/, "")) : [];
  return [hex20(String(address ?? "")), ...t, String(data ?? "").toLowerCase().replace(/^0x/, "").padStart(64, "0")].join(":");
}
