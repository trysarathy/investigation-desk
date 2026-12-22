/** A small fictional chain behind a JSON-RPC transport, so the tests go through the real viem adapter. */
import { createHash } from "node:crypto";
import { EVM_CHAIN_IDS, EvmIngestSource, streamTokens } from "@/lib/clearline/chain-ingest/evm-source";
import { NETWORK_READ_SPECS } from "@/lib/clearline/merchant/chain";
import { DEFAULT_RETRY, RateLimiter, fakeRuntime } from "@/lib/clearline/merchant/chain/resilience";
import { type HttpTransport, Secrets } from "@/lib/clearline/merchant/chain/transport";

const h = (s: string, bytes = 32) => "0x" + createHash("sha256").update(s).digest("hex").slice(0, bytes * 2);
const hex = (n: bigint | number) => "0x" + BigInt(n).toString(16);
const topic = (a: string) => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
export const SIGNATURE = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const WALLET = h("wallet", 20), PAYER = h("payer", 20);
export const USDC = NETWORK_READ_SPECS.base.tokens[0].contract;
export const RPC_URL = "https://rpc.example.test/v2/secret-key-123456";

interface Tx { name: string; amount: bigint; to?: string; contract?: string; logIndex?: number }

export class FakeChain {
  chainId: number;
  finalizedAt: number | null = 0;
  maxSpan = Infinity;
  /** Transactions the source leaves out of eth_getLogs (a node that is behind). */
  hidden = new Set<string>();
  readonly calls: { method: string; params: unknown[] }[] = [];
  /** Runs before each answer; may return an HTTP answer of its own. */
  before?: (method: string, params: unknown[]) => { status: number; headers?: Record<string, string>; body?: string } | void;
  private blocks: { fork: string; txs: Tx[] }[];
  readonly rt = fakeRuntime();

  /** Base unless said otherwise; an Arbitrum One chain answers with its own chain id and USDC contract (B117). */
  constructor(length: number, readonly network: "base" | "arbitrum_one" | "ethereum" | "polygon" = "base") {
    this.chainId = EVM_CHAIN_IDS[network];
    this.blocks = Array.from({ length }, () => ({ fork: "a", txs: [] }));
  }
  get head() { return this.blocks.length - 1; }
  grow(n: number) { for (let i = 0; i < n; i++) this.blocks.push({ fork: this.blocks[this.head].fork, txs: [] }); return this; }
  pay(block: number, name: string, amount: bigint, more: Partial<Tx> = {}) { this.blocks[block].txs.push({ name, amount, ...more }); return this; }
  /** Every block from here on is replaced: new hashes, no transactions. */
  reorg(from: number, fork: string, length = this.blocks.length) {
    this.blocks = [...this.blocks.slice(0, from), ...Array.from({ length: length - from }, () => ({ fork, txs: [] as Tx[] }))];
    return this;
  }
  hash(n: number) { return h(`block:${n}:${this.blocks[n].fork}`); }

  private answer(method: string, params: unknown[]): unknown {
    if (method === "eth_chainId") return hex(this.chainId);
    if (method === "eth_blockNumber") return hex(this.head);
    if (method === "eth_getBlockByNumber") {
      const n = params[0] === "finalized" ? this.finalizedAt : Number(BigInt(params[0] as string));
      if (n === null || n > this.head) return null;
      return { number: hex(n), hash: this.hash(n), parentHash: n ? this.hash(n - 1) : h("none"), timestamp: hex(1_760_000_000 + n) };
    }
    const f = params[0] as { fromBlock: string; toBlock: string; address: string[]; topics: string[] };
    const from = Number(BigInt(f.fromBlock)), to = Number(BigInt(f.toBlock));
    if (to - from + 1 > this.maxSpan) throw new Error(`eth_getLogs is limited to a ${this.maxSpan} block range`);
    const out: unknown[] = [];
    for (let n = from; n <= Math.min(to, this.head); n++) for (const t of this.blocks[n].txs) {
      const contract = (t.contract ?? streamTokens(this.network)[0].contract).toLowerCase(), dest = topic(t.to ?? WALLET);
      if (this.hidden.has(t.name) || !f.address.map((a) => a.toLowerCase()).includes(contract) || dest !== f.topics[2].toLowerCase()) continue;
      out.push({ address: contract, topics: [SIGNATURE, topic(PAYER), dest], data: "0x" + t.amount.toString(16).padStart(64, "0"), blockNumber: hex(n), blockHash: this.hash(n), transactionHash: h(`tx:${t.name}`), transactionIndex: "0x0", logIndex: hex(t.logIndex ?? 0), removed: false });
    }
    return out;
  }

  readonly transport: HttpTransport = async (req) => {
    const { method, params } = JSON.parse(req.body!) as { method: string; params: unknown[] };
    this.calls.push({ method, params });
    const own = this.before?.(method, params);
    if (own) return { status: own.status, headers: own.headers ?? {}, body: own.body ?? "" };
    try { return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: this.answer(method, params) }) }; } catch (e) {
      return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: (e as Error).message } }) };
    }
  };

  source() {
    return new EvmIngestSource({ network: this.network, rpcUrl: RPC_URL, tokens: streamTokens(this.network), request: {
      transport: this.transport, limiter: new RateLimiter({ capacity: 1000, refillPerSec: 1000 }, this.rt), retry: DEFAULT_RETRY, rt: this.rt, secrets: new Secrets(Secrets.fromUrl(RPC_URL)), source: "evm-rpc",
    } });
  }
}
export const txHash = (name: string) => h(`tx:${name}`);
