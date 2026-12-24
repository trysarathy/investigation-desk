/** v4 M7 part 5 (B124): Solana as a source of the continuous reader, against a small fictional Solana node. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryIngestStore } from "@/lib/clearline/chain-ingest/memory-store";
import { IngestReadError, RangeTooLargeError, transferKey } from "@/lib/clearline/chain-ingest/model";
import { SOLANA_CHAIN_ID, SOLANA_INGEST_READ_METHODS, SOLANA_MAINNET_GENESIS, SolanaIngestSource } from "@/lib/clearline/chain-ingest/solana-source";
import { syncStream } from "@/lib/clearline/chain-ingest/sync";
import { SPL_TOKEN_PROGRAM, SolanaReader } from "@/lib/clearline/merchant/chain/solana";
import { DEFAULT_RETRY, RateLimiter, fakeRuntime } from "@/lib/clearline/merchant/chain/resilience";
import { type HttpTransport, Secrets } from "@/lib/clearline/merchant/chain/transport";
import type { TokenConfig } from "@/lib/clearline/merchant/types";

const ALPHA = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A fictional base58-looking string of `len` characters, made from a hash. */
const b58 = (s: string, len = 44) => {
  let out = "", i = 0;
  while (out.length < len) for (const byte of createHash("sha256").update(`${s}:${i++}`).digest()) { if (out.length < len) out += ALPHA[byte % 58]; }
  return out;
};
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // Circle's mainnet mint (public)
const TOKENS: TokenConfig[] = [{ network: "solana", contract: USDC, symbol: "USDC", decimals: 6 }];
const WALLET = b58("wallet"), PAYER = b58("payer"), WALLET_ATA = b58("wallet-ata"), PAYER_ATA = b58("payer-ata");
const LOOK_MINT = b58("look-alike-mint"), LOOK_ATA = b58("look-ata");
const RPC = "https://solana.example.test/";

interface Tx { name: string; amount: bigint; failed?: boolean; mint?: string; decimals?: number; ata?: string }

class FakeSolana {
  slots: { fork: string; txs: Tx[] }[];
  skipped = new Set<number>();
  finalizedAt = 0;
  genesis = SOLANA_MAINNET_GENESIS;
  readonly calls: { method: string; params: unknown[] }[] = [];
  readonly rt = fakeRuntime();
  constructor(n: number) { this.slots = Array.from({ length: n }, () => ({ fork: "a", txs: [] })); }
  get head() { return this.slots.length - 1; }
  hash(n: number) { return b58(`block:${n}:${this.slots[n].fork}`); }
  sig(t: Tx) { return b58(`sig:${t.name}`, 88); }
  pay(slot: number, tx: Tx) { this.slots[slot].txs.push(tx); return this; }
  private all() { return this.slots.flatMap((s, n) => (this.skipped.has(n) ? [] : s.txs.map((t) => ({ t, n })))); }
  private answer(method: string, params: unknown[]): unknown {
    if (method === "getGenesisHash") return this.genesis;
    if (method === "getSlot") return (params[0] as { commitment: string }).commitment === "finalized" ? this.finalizedAt : this.head;
    if (method === "getBlocks") {
      const [lo, hi] = params as [number, number];
      return Array.from({ length: Math.min(hi, this.head) - lo + 1 }, (_, k) => lo + k).filter((n) => !this.skipped.has(n));
    }
    if (method === "getBlock") {
      const n = params[0] as number;
      if (n > this.head || this.skipped.has(n)) return null;
      return { blockhash: this.hash(n), blockTime: 1_766_000_000 + Math.floor(n * 0.4), parentSlot: n - 1 };
    }
    if (method === "getTokenAccountsByOwner") {
      const acc = (pubkey: string, mint: string) => ({ pubkey, account: { data: { parsed: { info: { mint, owner: WALLET } } } } });
      return { value: [acc(WALLET_ATA, USDC), acc(LOOK_ATA, LOOK_MINT)] };
    }
    if (method === "getSignaturesForAddress") {
      const [ata, o] = params as [string, { limit: number; before?: string }];
      const mine = this.all().filter(({ t }) => (t.ata ?? WALLET_ATA) === ata).reverse(); // newest first
      const start = o.before ? mine.findIndex(({ t }) => this.sig(t) === o.before) + 1 : 0;
      return mine.slice(start, start + o.limit).map(({ t, n }) => ({ signature: this.sig(t), slot: n, err: t.failed ? { InstructionError: [0, "Custom"] } : null, blockTime: 1_766_000_000 }));
    }
    if (method === "getTransaction") {
      const hit = this.all().find(({ t }) => this.sig(t) === params[0]);
      if (!hit) return null;
      const { t, n } = hit, mint = t.mint ?? USDC, dest = t.ata ?? WALLET_ATA;
      return {
        slot: n, blockTime: 1_766_000_000,
        transaction: { message: { accountKeys: [{ pubkey: PAYER }, { pubkey: PAYER_ATA }, { pubkey: dest }], instructions: [
          { programId: "ComputeBudget111111111111111111111111111111", parsed: { type: "setComputeUnitLimit", info: {} } },
          { programId: SPL_TOKEN_PROGRAM, parsed: { type: "transferChecked", info: { source: PAYER_ATA, destination: dest, mint, authority: PAYER, tokenAmount: { amount: t.amount.toString(), decimals: t.decimals ?? 6 } } } },
        ] } },
        meta: { err: t.failed ? { InstructionError: [0, "Custom"] } : null, innerInstructions: [],
          preTokenBalances: [{ accountIndex: 1, mint, owner: PAYER }, { accountIndex: 2, mint, owner: WALLET }],
          postTokenBalances: [{ accountIndex: 1, mint, owner: PAYER }, { accountIndex: 2, mint, owner: WALLET }] },
      };
    }
    throw new Error(`unexpected ${method}`);
  }
  readonly transport: HttpTransport = async (req) => {
    const { method, params } = JSON.parse(req.body!) as { method: string; params: unknown[] };
    this.calls.push({ method, params });
    try { return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: this.answer(method, params) }) }; } catch (e) {
      return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: (e as Error).message } }) };
    }
  };
  request(source = "solana-rpc") { return { transport: this.transport, limiter: new RateLimiter({ capacity: 10_000, refillPerSec: 10_000 }, this.rt), retry: DEFAULT_RETRY, rt: this.rt, secrets: new Secrets([]), source }; }
  source(maxSignaturePages?: number, maxTransactions?: number) { return new SolanaIngestSource({ rpcUrl: RPC, tokens: TOKENS, request: this.request(), ...(maxSignaturePages ? { maxSignaturePages } : {}), ...(maxTransactions ? { maxTransactions } : {}) }); }
}

describe("SolanaIngestSource (B124)", () => {
  it("reads USDC to the wallet: signature, the per-check reader's logIndex, owners not token accounts, slot as block", async () => {
    const c = new FakeSolana(20).pay(4, { name: "a", amount: 1_250_000n }).pay(9, { name: "b", amount: 7n });
    const got = await c.source().transfers(WALLET, 0n, 19n);
    expect(got.map((t) => [t.txHash, t.logIndex, t.blockNumber, t.blockHash, t.from, t.to, t.amountBaseUnits, t.tokenContract, t.chainId])).toEqual([
      [c.sig({ name: "a", amount: 0n }), 1000, 4n, c.hash(4), PAYER, WALLET, 1_250_000n, USDC, SOLANA_CHAIN_ID],
      [c.sig({ name: "b", amount: 0n }), 1000, 9n, c.hash(9), PAYER, WALLET, 7n, USDC, SOLANA_CHAIN_ID],
    ]);
    expect(got[0].raw).toMatchObject({ address: USDC, topics: ["transferChecked", PAYER_ATA, WALLET_ATA], data: "1250000" });
    expect(got[0].timestamp).toBe(new Date((1_766_000_000 + 1) * 1000).toISOString());
  });

  it("gives the same fact as the per-check reader (signature and logIndex)", async () => {
    const c = new FakeSolana(10).pay(4, { name: "a", amount: 5n });
    const ingest = await c.source().transfers(WALLET, 0n, 9n);
    const r = new SolanaReader({ rpcUrl: RPC, tokens: TOKENS, transport: c.transport, rt: c.rt } as unknown as ConstructorParameters<typeof SolanaReader>[0]);
    const o = await r.getTransfer(ingest[0].txHash);
    expect(o.status).toBe("ok");
    if (o.status === "ok") expect(o.transfers.map((t) => [t.txHash, t.logIndex, t.amountBaseUnits])).toEqual([[ingest[0].txHash, ingest[0].logIndex, 5n]]);
  });

  it("leaves out failed transactions, look-alike mints, wrong decimals and slots outside the span", async () => {
    const c = new FakeSolana(20)
      .pay(3, { name: "failed", amount: 9n, failed: true })
      .pay(4, { name: "look", amount: 9n, mint: LOOK_MINT, ata: LOOK_ATA })
      .pay(5, { name: "decimals", amount: 9n, decimals: 9 })
      .pay(6, { name: "ok", amount: 1n })
      .pay(15, { name: "later", amount: 2n });
    const got = await c.source().transfers(WALLET, 5n, 10n);
    expect(got.map((t) => t.amountBaseUnits)).toEqual([1n]);
    // the look-alike account is never even listed
    expect(c.calls.filter((x) => x.method === "getSignaturesForAddress").map((x) => x.params[0])).toEqual([WALLET_ATA]);
  });

  it("answers a skipped slot with a stable stand-in, and null for a slot not reached yet", async () => {
    const c = new FakeSolana(10);
    c.skipped.add(6);
    const s = c.source();
    expect(await s.block(6n)).toEqual({ number: 6n, hash: "skipped:6", timestampMs: (1_766_000_000 + 2) * 1000 });
    expect(await s.block(7n)).toMatchObject({ number: 7n, hash: c.hash(7) });
    expect(await s.block(10n)).toBeNull();
  });

  it("refuses a source that is not Solana mainnet", async () => {
    const c = new FakeSolana(3);
    c.genesis = b58("devnet");
    await expect(c.source().check()).rejects.toBeInstanceOf(IngestReadError);
  });

  it("too many pages of signatures becomes RangeTooLargeError, so the sync halves the span", async () => {
    const c = new FakeSolana(3);
    for (let i = 0; i < 1001; i++) c.pay(2, { name: `p${i}`, amount: 1n });
    await expect(c.source(1).transfers(WALLET, 0n, 1n)).rejects.toBeInstanceOf(RangeTooLargeError);
  });

  it("more transactions in a span than the cap becomes RangeTooLargeError before any getTransaction (B174)", async () => {
    const c = new FakeSolana(10);
    for (let i = 0; i < 4; i++) c.pay(2, { name: `q${i}`, amount: 1n });
    await expect(c.source(undefined, 3).transfers(WALLET, 0n, 9n)).rejects.toBeInstanceOf(RangeTooLargeError);
    expect(c.calls.filter((x) => x.method === "getTransaction")).toEqual([]);
    expect(await c.source(undefined, 4).transfers(WALLET, 0n, 9n)).toHaveLength(4);
  });

  it("follows Solana with the same sync, asks only read methods, final only at or below the finalized slot", async () => {
    const c = new FakeSolana(60).pay(5, { name: "a", amount: 100n }).pay(50, { name: "late", amount: 1n });
    c.skipped.add(20);
    c.finalizedAt = 30;
    const store = new MemoryIngestStore(), o = { address: WALLET, startBlock: 0n, finalDepth: 32, headLag: 0n };
    await syncStream(c.source(), store, o);
    await syncStream(c.source(), store, o);
    expect([...store.rows.values()].map((r) => [r.amountBaseUnits, r.final])).toEqual([[100n, true], [1n, false]]);
    expect(store.state!.finalTo).toBe(28n);
    for (const m of new Set(c.calls.map((x) => x.method))) expect(SOLANA_INGEST_READ_METHODS as readonly string[]).toContain(m);
  });

  it("refuses any other method before a request leaves", async () => {
    const c = new FakeSolana(3);
    const s = c.source() as unknown as { rpc(m: string, p: unknown[]): Promise<unknown> };
    await expect(s.rpc("sendTransaction", ["x"])).rejects.toThrow("refused");
    expect(c.calls).toEqual([]);
  });
});

it("a transfer's key keeps a Solana signature exactly, and hex ids in lower case (B173)", () => {
  const sig = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW"; // fictional
  expect(transferKey({ chainId: SOLANA_CHAIN_ID, txHash: sig, logIndex: 1001 })).toBe(`${SOLANA_CHAIN_ID}|${sig}|1001`);
  expect(transferKey({ chainId: SOLANA_CHAIN_ID, txHash: sig, logIndex: 0 })).not.toBe(transferKey({ chainId: SOLANA_CHAIN_ID, txHash: sig.toLowerCase(), logIndex: 0 }));
  expect(transferKey({ chainId: 8453, txHash: `0x${"AB".repeat(32)}`, logIndex: 2 })).toBe(`8453|0x${"ab".repeat(32)}|2`);
  expect(transferKey({ chainId: 728126428, txHash: "CD".repeat(32), logIndex: 0 })).toBe(`728126428|${"cd".repeat(32)}|0`);
});
