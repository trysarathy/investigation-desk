/** v4 M7 part 4 (B122, B170): TRON's JSON-RPC as a source of the continuous reader, against a small fictional TRON node. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryIngestStore } from "@/lib/clearline/chain-ingest/memory-store";
import { IngestReadError, RangeTooLargeError } from "@/lib/clearline/chain-ingest/model";
import { syncStream } from "@/lib/clearline/chain-ingest/sync";
import { TRON_CHAIN_ID, TronIngestSource } from "@/lib/clearline/chain-ingest/tron-source";
import { tronBase58ToHex20, tronHexToBase58 } from "@/lib/clearline/merchant/chain/base58";
import { TOKENS, USDT_TRON } from "@/lib/clearline/merchant/config";
import { DEFAULT_RETRY, RateLimiter, fakeRuntime } from "@/lib/clearline/merchant/chain/resilience";
import { type HttpTransport, Secrets } from "@/lib/clearline/merchant/chain/transport";

const h = (s: string, bytes = 32) => createHash("sha256").update(s).digest("hex").slice(0, bytes * 2);
const hex = (n: bigint | number) => "0x" + BigInt(n).toString(16);
const SIG = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
// fictional addresses, made from hashes
const WALLET = tronHexToBase58(h("wallet", 20)), PAYER = tronHexToBase58(h("payer", 20)), LOOKALIKE = h("look-alike", 20);
const topic = (base58: string) => "0x" + tronBase58ToHex20(base58).padStart(64, "0");
const RPC = "https://tron.example.test/jsonrpc";

interface Tx { name: string; amount: bigint; to?: string; contract?: string; failed?: boolean; before?: number;
  /** gettransactioninfobyid lists the payment first, before the transaction's other logs (receipt order differs). */
  infoPaymentFirst?: boolean; /** The same transfer twice in one transaction. */ twice?: boolean }
const OTHER = h("other-contract", 20);

class FakeTron {
  blocks: { fork: string; txs: Tx[] }[];
  finalizedAt: number | null = 0;
  maxSpan = 5_000;
  readonly calls: { method: string; params: unknown[] }[] = [];
  readonly rt = fakeRuntime();
  chainId = TRON_CHAIN_ID;
  constructor(n: number) { this.blocks = Array.from({ length: n }, () => ({ fork: "a", txs: [] })); }
  get head() { return this.blocks.length - 1; }
  hash(n: number) { return "0x" + h(`block:${n}:${this.blocks[n].fork}`); }
  pay(block: number, tx: Tx) { this.blocks[block].txs.push(tx); return this; }
  private logsOf(n: number) {
    // each payment sits after `before` other logs of its own transaction, and after the logs of earlier transactions
    let i = 0;
    return this.blocks[n].txs.map((t) => { i += t.before ?? 0; return { t, at: i++ }; });
  }
  private answer(method: string, params: unknown[]): unknown {
    if (method === "eth_chainId") return hex(this.chainId);
    if (method === "eth_blockNumber") return hex(this.head);
    if (method === "eth_getBlockByNumber") {
      const n = params[0] === "finalized" ? this.finalizedAt : Number(BigInt(params[0] as string));
      if (n === null || n > this.head) return null;
      return { number: hex(n), hash: this.hash(n), timestamp: hex(1_766_000_000 + 3 * n) };
    }
    const f = params[0] as { fromBlock: string; toBlock: string; address: string[]; topics: (string | null)[] };
    const from = Number(BigInt(f.fromBlock)), to = Number(BigInt(f.toBlock));
    if (to - from + 1 > this.maxSpan) throw new Error(`exceed max block range: ${this.maxSpan}`);
    const out: unknown[] = [];
    for (let n = from; n <= Math.min(to, this.head); n++) for (const { t, at } of this.logsOf(n)) {
      const contract = "0x" + (t.contract ?? tronBase58ToHex20(USDT_TRON));
      if (!f.address.includes(contract) || topic(t.to ?? WALLET) !== f.topics[2]) continue;
      for (let k = 0; k < (t.twice ? 2 : 1); k++) out.push({ address: contract, topics: [SIG, topic(PAYER), topic(t.to ?? WALLET)], data: "0x" + t.amount.toString(16).padStart(64, "0"), blockNumber: hex(n), blockHash: this.hash(n), transactionHash: "0x" + h(`tx:${t.name}`), logIndex: hex(at + k * 100), removed: false });
    }
    return out;
  }
  /** POST /wallet/gettransactioninfobyid, as TRON's HTTP API answers it (addresses and topics without 0x). */
  txInfo(id: string): unknown {
    for (let n = 0; n <= this.head; n++) for (const t of this.blocks[n].txs) if (h(`tx:${t.name}`) === id) {
      const pay = { address: "41" + (t.contract ?? tronBase58ToHex20(USDT_TRON)), topics: [SIG, topic(PAYER), topic(t.to ?? WALLET)].map((x) => x.slice(2)), data: t.amount.toString(16).padStart(64, "0") };
      const others = Array.from({ length: t.before ?? 0 }, (_, k) => ({ address: OTHER, topics: [SIG.slice(2), h(`o${k}`), h(`p${k}`)], data: "01".padStart(64, "0") }));
      const pays = t.twice ? [pay, pay] : [pay];
      return { id, blockNumber: n, blockTimeStamp: (1_766_000_000 + 3 * n) * 1000, receipt: { result: t.failed ? "REVERT" : "SUCCESS" }, log: t.infoPaymentFirst ? [...pays, ...others] : [...others, ...pays] };
    }
    return {};
  }
  readonly transport: HttpTransport = async (req) => {
    if (new URL(req.url).pathname === "/wallet/gettransactioninfobyid") {
      this.calls.push({ method: "wallet/gettransactioninfobyid", params: [JSON.parse(req.body!).value] });
      return { status: 200, headers: {}, body: JSON.stringify(this.txInfo(JSON.parse(req.body!).value)) };
    }
    const { method, params } = JSON.parse(req.body!) as { method: string; params: unknown[] };
    this.calls.push({ method, params });
    try { return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: this.answer(method, params) }) }; } catch (e) {
      return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: (e as Error).message } }) };
    }
  };
  source() {
    return new TronIngestSource({ rpcUrl: RPC, tokens: TOKENS, request: {
      transport: this.transport, limiter: new RateLimiter({ capacity: 1000, refillPerSec: 1000 }, this.rt), retry: DEFAULT_RETRY, rt: this.rt, secrets: new Secrets([]), source: "tron-jsonrpc",
    } });
  }
}

describe("TronIngestSource (B122)", () => {
  it("reads USDT to the wallet in TRON's own forms: base58 addresses, transaction id without 0x, place in the transaction", async () => {
    const c = new FakeTron(10).pay(3, { name: "a", amount: 1_250_000n }).pay(3, { name: "b", amount: 7n, before: 2 });
    const got = await c.source().transfers(WALLET, 0n, 9n);
    expect(got.map((t) => [t.txHash, t.logIndex, t.raw.logIndex, t.from, t.to, t.amountBaseUnits, t.tokenContract, t.chainId])).toEqual([
      [h("tx:a"), 0, 0, PAYER, WALLET, 1_250_000n, USDT_TRON, TRON_CHAIN_ID],
      [h("tx:b"), 2, 3, PAYER, WALLET, 7n, USDT_TRON, TRON_CHAIN_ID],
    ]);
    expect(got[0].timestamp).toBe(new Date((1_766_000_000 + 9) * 1000).toISOString());
    // the filter names the token and the wallet as 20-byte hex, never base58 and never the 41 prefix
    const f = c.calls.find((x) => x.method === "eth_getLogs")!.params[0] as { address: string[]; topics: (string | null)[] };
    expect(f.address).toEqual(["0x" + tronBase58ToHex20(USDT_TRON)]);
    expect(f.topics).toEqual([SIG, null, topic(WALLET)]);
  });

  it("asks only read methods", async () => {
    const c = new FakeTron(30).pay(3, { name: "a", amount: 5n });
    c.finalizedAt = 29;
    await syncStream(c.source(), new MemoryIngestStore(), { address: WALLET, startBlock: 0n, finalDepth: 19, headLag: 0n });
    expect(new Set(c.calls.map((x) => x.method))).toEqual(new Set(["eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_getLogs", "wallet/gettransactioninfobyid"]));
    expect(c.calls.filter((x) => x.method === "wallet/gettransactioninfobyid").map((x) => x.params[0])).toEqual([h("tx:a")]);
  });

  it("the place comes from gettransactioninfobyid's own list, whatever order the receipt has (B170)", async () => {
    const c = new FakeTron(10).pay(3, { name: "first", amount: 4n, before: 2, infoPaymentFirst: true }).pay(4, { name: "two", amount: 6n, before: 1, twice: true });
    const got = await c.source().transfers(WALLET, 0n, 9n);
    // block-wide index 2 (after two other logs), but first in the transaction's own list: the per-check reader says 0 too
    expect(got.map((t) => [t.txHash, t.logIndex, t.raw.logIndex])).toEqual([[h("tx:first"), 0, 2], [h("tx:two"), 1, 1], [h("tx:two"), 2, 101]]);
    // one read per transaction, not per log
    expect(c.calls.filter((x) => x.method === "wallet/gettransactioninfobyid")).toHaveLength(2);
  });

  it("refuses a transaction the node does not know, or in another block", async () => {
    const c = new FakeTron(5).pay(2, { name: "x", amount: 3n });
    const real = c.txInfo.bind(c);
    c.txInfo = () => ({});
    await expect(c.source().transfers(WALLET, 0n, 4n)).rejects.toThrow(/no such transaction/);
    c.txInfo = (id) => ({ ...(real(id) as object), blockNumber: 1 });
    await expect(c.source().transfers(WALLET, 0n, 4n)).rejects.toThrow(/another block/);
    c.txInfo = (id) => ({ ...(real(id) as object), log: [] });
    await expect(c.source().transfers(WALLET, 0n, 4n)).rejects.toThrow(/does not hold the log/);
  });

  it("follows TRON with the same sync: final only when deep enough and at or below TRON's finalized block", async () => {
    const c = new FakeTron(40).pay(5, { name: "a", amount: 100n }).pay(30, { name: "late", amount: 1n });
    c.finalizedAt = 10;
    const store = new MemoryIngestStore(), o = { address: WALLET, startBlock: 0n, finalDepth: 19, headLag: 0n };
    await syncStream(c.source(), store, o); // first read
    await syncStream(c.source(), store, o); // second read
    expect([...store.rows.values()].map((r) => [r.txHash, r.final])).toEqual([[h("tx:a"), true], [h("tx:late"), false]]);
    expect(store.state!.finalTo).toBe(10n);
  });

  it("zero transfers, failed transactions, look-alike tokens and other answers", async () => {
    expect(await new FakeTron(5).pay(2, { name: "z", amount: 0n }).source().transfers(WALLET, 0n, 4n)).toEqual([]);
    await expect(new FakeTron(5).pay(2, { name: "f", amount: 3n, failed: true }).source().transfers(WALLET, 0n, 4n)).rejects.toThrow(/did not succeed/);
    // a look-alike token is not asked for; a node that hands one back anyway is not trusted
    const c = new FakeTron(5).pay(2, { name: "l", amount: 3n, contract: LOOKALIKE });
    expect(await c.source().transfers(WALLET, 0n, 4n)).toEqual([]);
    const liar = new FakeTron(5).pay(2, { name: "l", amount: 3n, contract: LOOKALIKE });
    const real = liar.transport;
    (liar as { transport: HttpTransport }).transport = async (r) => {
      const b = JSON.parse(r.body!); if (b.method === "eth_getLogs") b.params[0].address.push("0x" + LOOKALIKE);
      return real({ ...r, body: JSON.stringify(b) });
    };
    await expect(liar.source().transfers(WALLET, 0n, 4n)).rejects.toThrow(/not asked for/);
  });

  it("a span TRON refuses is RangeTooLargeError, so sync halves it", async () => {
    const c = new FakeTron(60).pay(50, { name: "a", amount: 9n });
    c.maxSpan = 8; c.finalizedAt = 59;
    await expect(c.source().transfers(WALLET, 0n, 59n)).rejects.toBeInstanceOf(RangeTooLargeError);
    const store = new MemoryIngestStore();
    await syncStream(c.source(), store, { address: WALLET, startBlock: 0n, finalDepth: 2, headLag: 0n, maxSpan: 64n });
    expect(store.rows.size).toBe(1);
  });

  it("refuses another chain and an address that is not TRON", async () => {
    const c = new FakeTron(3); c.chainId = 1;
    await expect(c.source().check()).rejects.toThrow(/serves chain 1, not tron/);
    await expect(new FakeTron(3).source().transfers("0x" + h("evm", 20), 0n, 2n)).rejects.toThrow();
    await expect(new FakeTron(3).source().block(9n)).resolves.toBeNull();
    expect(new IngestReadError("x")).toBeInstanceOf(Error);
  });
});
