/**
 * v4 M1: ERC-20 Transfer logs of an EVM network through viem (founder brief §1). READ-ONLY: every request passes one
 * list of four read methods; there is no wallet client, account or signing method here.
 *
 * viem does the typed decoding; our own transport does the HTTP (outbound host policy, rate limit per host, retries with
 * backoff and Retry-After, keys removed from every message: ../merchant/chain/resilience.ts).
 *
 * Checked on 21 Dec 2026:
 * - Base USDC contract: https://developers.circle.com/stablecoins/usdc-contract-addresses (the address in networks.ts).
 * - Base makes a block about every 200 ms, posts it to Ethereum after about 2 minutes, and Ethereum finalises that
 *   batch after about 20: https://docs.base.org/base-chain/network-information/transaction-finality
 * - The block span of one eth_getLogs differs per provider and plan: QuickNode 5 (trial) or 10,000 (paid),
 *   https://www.quicknode.com/docs/base/eth_getLogs; Alchemy 10 (free) or no limit (paid),
 *   https://www.alchemy.com/docs/chains/base/base-api-endpoints/eth-get-logs. So the span is never fixed: sync.ts halves
 *   it when a provider refuses.
 */
import { type PublicClient, createPublicClient, custom, getAddress, parseAbiItem } from "viem";
import { TOKENS } from "../merchant/config";
import { type EvmNetwork } from "../merchant/chain/ethereum";
import { NETWORK_READ_SPECS } from "../merchant/chain/networks";
import { type RequestContext, resilientRequest } from "../merchant/chain/resilience";
import type { TokenConfig } from "../merchant/types";
import { type BlockRef, type Hex, IngestReadError, type IngestSource, type IngestedTransfer, RangeTooLargeError } from "./model";

export const EVM_CHAIN_IDS: Readonly<Record<EvmNetwork, number>> = { ethereum: 1, polygon: 137, base: 8453, arbitrum_one: 42161 };

/**
 * The tokens the continuous reader asks for on a network. Ethereum's come from the rc7 list in ../merchant/config.ts
 * (USDC 0xA0b8…eB48 is Circle's published Ethereum address, checked again on 22 Dec 2026 at
 * https://developers.circle.com/stablecoins/usdc-contract-addresses; USDT is the address the per-check reader already
 * uses); the flagged networks' come from networks.ts. Handing over still keeps only the workspace's own token_config.
 */
export function streamTokens(network: EvmNetwork): readonly TokenConfig[] {
  return network === "ethereum" ? TOKENS.filter((k) => k.network === "ethereum") : NETWORK_READ_SPECS[network].tokens;
}

const READ_METHODS: ReadonlySet<string> = new Set(["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_getLogs"]);
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const SPAN_REFUSED = /range|too many|too large|limit exceeded|more than|response size|block limit/i;

export interface EvmSourceOptions { network: EvmNetwork; rpcUrl: string; tokens: readonly TokenConfig[]; request: RequestContext }

export class EvmIngestSource implements IngestSource {
  readonly chainId: number;
  readonly evidence: { source: string; host: string };
  private readonly client: PublicClient;
  private readonly tokens: ReadonlyMap<string, TokenConfig>;
  private nextId = 1;

  constructor(private readonly o: EvmSourceOptions) {
    this.chainId = EVM_CHAIN_IDS[o.network];
    this.evidence = { source: o.request.source, host: new URL(o.rpcUrl).host };
    this.tokens = new Map(o.tokens.filter((t) => t.network === o.network).map((t) => [t.contract.toLowerCase(), t]));
    if (this.tokens.size === 0) throw new Error(`no token is configured on ${o.network}`);
    // no retry and no cache in viem: retries are counted in one place, and a head read must be a new read
    this.client = createPublicClient({ cacheTime: 0, transport: custom({ request: (r) => this.rpc(r) }, { retryCount: 0 }) });
  }

  private async rpc({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
    if (!READ_METHODS.has(method)) throw new Error("refused: not a read-only RPC method");
    const { request, rpcUrl } = this.o;
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params: params ?? [] });
    const r = await resilientRequest(request, { url: rpcUrl, method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body }, method);
    // some providers refuse a wide span with HTTP 400 or 413 instead of a JSON-RPC error
    if (!r.ok) throw method === "eth_getLogs" && (r.status === 400 || r.status === 413) ? new RangeTooLargeError(r.reason) : new IngestReadError(r.reason);
    let j: { result?: unknown; error?: { code?: number; message?: string } };
    try { j = JSON.parse(r.response.body); } catch { throw new IngestReadError(`${method}: the answer is not JSON`); }
    if (j && typeof j === "object" && j.error) {
      const said = request.secrets.redact(String(j.error.message ?? "error")).slice(0, 200);
      throw method === "eth_getLogs" && SPAN_REFUSED.test(said) ? new RangeTooLargeError(`${method}: ${said}`) : new IngestReadError(`${method}: ${said}`);
    }
    if (!j || typeof j !== "object" || !("result" in j)) throw new IngestReadError(`${method}: no result`);
    return j.result;
  }

  /** viem wraps what the transport throws; hand back our own error, never viem's text. */
  private async read<T>(what: string, f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      for (let x: unknown = e; x instanceof Error; x = x.cause) if (x instanceof IngestReadError) throw x;
      throw new IngestReadError(`${what}: the answer could not be read (${e instanceof Error ? e.name : "error"})`);
    }
  }

  async check(): Promise<void> {
    const id = await this.read("eth_chainId", () => this.client.getChainId());
    if (id !== this.chainId) throw new IngestReadError(`the configured source serves chain ${id}, not ${this.o.network} (${this.chainId})`);
  }

  head(): Promise<bigint> { return this.read("eth_blockNumber", () => this.client.getBlockNumber({ cacheTime: 0 })); }

  async finalized(): Promise<bigint | null> { return (await this.blockAt("finalized"))?.number ?? null; }

  block(number: bigint) { return this.blockAt(number); }

  private async blockAt(at: bigint | "finalized"): Promise<(BlockRef & { timestampMs: number }) | null> {
    // asked for directly: viem's getBlock throws on a block the node does not have, and "not there yet" is an answer here
    const b = await this.read("eth_getBlockByNumber", () => this.client.request({ method: "eth_getBlockByNumber", params: [at === "finalized" ? at : `0x${at.toString(16)}`, false] }));
    if (b === null) return null;
    if (!b.hash || !b.number) throw new IngestReadError("eth_getBlockByNumber: a block without a number or hash");
    const number = BigInt(b.number);
    if (at !== "finalized" && number !== at) throw new IngestReadError("eth_getBlockByNumber: the answer is another block");
    return { number, hash: b.hash.toLowerCase(), timestampMs: Number(BigInt(b.timestamp)) * 1000 };
  }

  async transfers(address: string, fromBlock: bigint, toBlock: bigint): Promise<IngestedTransfer[]> {
    const to = getAddress(address);
    const logs = await this.read("eth_getLogs", () => this.client.getLogs({
      address: [...this.tokens.values()].map((t) => getAddress(t.contract.toLowerCase())), event: TRANSFER, args: { to }, fromBlock, toBlock, strict: true,
    }));
    const times = new Map<Hex, string>();
    const out: IngestedTransfer[] = [];
    for (const l of logs) {
      const token = this.tokens.get(l.address.toLowerCase());
      // the filter asked for exactly this; a source that answers with anything else is not trusted
      if (!token || l.blockNumber === null || l.blockNumber < fromBlock || l.blockNumber > toBlock || l.args.to.toLowerCase() !== address.toLowerCase() || l.removed) {
        throw new IngestReadError("eth_getLogs: the answer holds a log that was not asked for");
      }
      if (l.args.value === 0n) continue; // anyone can write a zero transfer from any address: it is never a payment
      let timestamp = times.get(l.blockHash);
      if (!timestamp) {
        const b = await this.blockAt(l.blockNumber);
        if (!b || b.hash !== l.blockHash.toLowerCase()) throw new IngestReadError("eth_getLogs: a log's block is not the block now at that height");
        times.set(l.blockHash, timestamp = new Date(b.timestampMs).toISOString());
      }
      out.push({
        chainId: this.chainId, txHash: l.transactionHash.toLowerCase(), logIndex: l.logIndex, blockNumber: l.blockNumber, blockHash: l.blockHash.toLowerCase(), timestamp,
        tokenContract: token.contract, symbol: token.symbol, decimals: token.decimals, from: getAddress(l.args.from), to, amountBaseUnits: l.args.value,
        raw: { address: l.address, topics: [...l.topics], data: l.data, blockNumber: l.blockNumber.toString(), blockHash: l.blockHash, transactionHash: l.transactionHash, logIndex: l.logIndex },
      });
    }
    return out;
  }
}
