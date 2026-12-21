import { describe, expect, it } from "vitest";
import { base, mainnet, arbitrum, polygon } from "viem/chains";
import { EVM_CHAIN_IDS } from "@/lib/clearline/chain-ingest/evm-source";
import { MemoryIngestStore } from "@/lib/clearline/chain-ingest/memory-store";
import { StreamMovedError, ingestFinality } from "@/lib/clearline/chain-ingest/model";
import { blockBefore, syncStream, withCheckpoint } from "@/lib/clearline/chain-ingest/sync";
import { FakeChain, USDC, WALLET, txHash } from "./fake-chain";

const opts = { address: WALLET, startBlock: 10n, finalDepth: 20, headLag: 2n, maxSpan: 16n };
const run = (c: FakeChain, s: MemoryIngestStore, more = {}) => syncStream(c.source(), s, { ...opts, ...more });
const row = (s: MemoryIngestStore, name: string, logIndex = 0) => s.rows.get(`8453|${txHash(name)}|${logIndex}`);

describe("v4 M1: reading transfers", () => {
  it("backfills from the start block and keeps exact base units, decimals and the raw log", async () => {
    const huge = 123_456_789_012_345_678_901_234_567n; // far past what a float can hold
    const c = new FakeChain(100).pay(9, "too-early", 1n).pay(12, "a", 250_000_001n).pay(60, "b", huge, { logIndex: 7 }).pay(61, "zero", 0n)
      .pay(62, "fake-token", 5n, { contract: "0x" + "11".repeat(20) }).pay(63, "elsewhere", 5n, { to: "0x" + "22".repeat(20) });
    const s = new MemoryIngestStore();
    const r = await run(c, s);
    expect(r).toMatchObject({ added: 2, finalised: 0, rolledBack: 0, caughtUp: true, behind: false, audit: [] });
    expect(r.state.cursor).toBe(97n);
    expect(row(s, "a")).toMatchObject({ amountBaseUnits: 250_000_001n, decimals: 6, symbol: "USDC", tokenContract: USDC, blockNumber: 12n, blockHash: c.hash(12), final: false });
    expect(row(s, "b", 7)!.amountBaseUnits).toBe(huge);
    expect(BigInt(row(s, "b", 7)!.raw.data)).toBe(huge);
    expect(row(s, "b", 7)!.raw).toMatchObject({ transactionHash: txHash("b"), blockNumber: "60", logIndex: 7 });
  });

  it("reads each block once per pass: running again adds nothing, and continues from the cursor", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n), s = new MemoryIngestStore();
    await run(c, s);
    expect(await run(c, s)).toMatchObject({ added: 0, rolledBack: 0 });
    c.grow(20).pay(70, "b", 6n);
    c.calls.length = 0;
    expect(await run(c, s)).toMatchObject({ added: 1 });
    expect(Math.min(...c.calls.filter((x) => x.method === "eth_getLogs").map((x) => Number((x.params[0] as { fromBlock: string }).fromBlock)))).toBe(58);
    expect(s.rows.size).toBe(2);
  });

  it("stops after its share of steps and goes on next time", async () => {
    const c = new FakeChain(200).pay(150, "late", 5n), s = new MemoryIngestStore();
    expect(await run(c, s, { maxSteps: 2 })).toMatchObject({ caughtUp: false, added: 0 });
    expect(s.state!.cursor).toBe(41n);
    for (let i = 0; i < 10; i++) await run(c, s, { maxSteps: 2 });
    expect(row(s, "late")).toBeDefined();
  });

  it("halves the span until the source accepts it", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n), s = new MemoryIngestStore();
    c.maxSpan = 5;
    expect(await run(c, s)).toMatchObject({ added: 1, caughtUp: true });
  });

  it("retries a busy source after the wait it asks for, and saves nothing when it stays down", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n), s = new MemoryIngestStore();
    let busy = 2;
    c.before = (m) => (m === "eth_getLogs" && busy-- > 0 ? { status: 429, headers: { "retry-after": "3" } } : undefined);
    expect(await run(c, s)).toMatchObject({ added: 1 });
    expect(c.rt.slept.filter((x) => x === 3000)).toHaveLength(2);
    c.before = () => ({ status: 503 });
    const saved = s.state;
    const e: Error = await run(c, s).then(() => { throw new Error("should fail"); }, (x) => x);
    expect(e.message).toContain("HTTP 503 after 5 attempts");
    expect(e.message).not.toContain("secret-key");
    expect(s.state).toBe(saved);
  });

  it("refuses a source that serves another chain, and one that answers with something else", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n);
    c.chainId = 1;
    await expect(run(c, new MemoryIngestStore())).rejects.toThrow("serves chain 1, not base (8453)");
    c.chainId = 8453;
    c.before = (m) => (m === "eth_getLogs" ? { status: 200, body: "<html>" } : undefined);
    await expect(run(c, new MemoryIngestStore())).rejects.toThrow("not JSON");
  });

  it("only ever sends the read-only methods", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n);
    c.finalizedAt = 40;
    const s = new MemoryIngestStore();
    await run(c, s); await run(c, s);
    expect([...new Set(c.calls.map((x) => x.method))].sort()).toEqual(["eth_blockNumber", "eth_chainId", "eth_getBlockByNumber", "eth_getLogs"]);
  });

  it("the chain ids are viem's", () => expect(EVM_CHAIN_IDS).toEqual({ ethereum: mainnet.id, polygon: polygon.id, base: base.id, arbitrum_one: arbitrum.id }));

  it("finds where a backfill starts in few reads, also when block times changed", async () => {
    const c = new FakeChain(5000), t0 = 1_760_000_000;
    expect(await blockBefore(c.source(), (t0 + 321) * 1000, 0)).toBe(321n);
    expect(await blockBefore(c.source(), 0)).toBe(0n);
    expect(await blockBefore(c.source(), (t0 + 9999) * 1000)).toBe(4999n);
    let reads = 0;
    // 2 s blocks up to 40,000,000, then five a second
    const time = (n: number) => (n <= 4e7 ? n * 2000 : 8e10 + (n - 4e7) * 200);
    const base = { ...c.source(), head: async () => 60_000_000n, block: async (n: bigint) => { reads++; return { number: n, hash: "x", timestampMs: time(Number(n)) }; } };
    const want = 8e10 + 1e9, got = time(Number(await blockBefore(base as never, want)));
    expect(got).toBeLessThanOrEqual(want);
    expect(want - got).toBeLessThanOrEqual(3_600_000);
    expect(reads).toBeLessThan(20);
  });

  it("stops when told to, and keeps what it saved", async () => {
    const c = new FakeChain(200), s = new MemoryIngestStore();
    let asked = 0;
    expect(await run(c, s, { shouldStop: () => ++asked > 2 })).toMatchObject({ caughtUp: false });
    expect(s.state!.cursor).toBe(41n);
  });
});

describe("v4 M1: finality", () => {
  it("pending, then confirmed at the network's depth, then final only from the second read", () => {
    const t = { blockNumber: 100n, final: false };
    expect(ingestFinality(t, 99n, 10)).toEqual({ state: "pending", confirmations: 0 });
    expect(ingestFinality(t, 108n, 10)).toEqual({ state: "pending", confirmations: 9 });
    expect(ingestFinality(t, 109n, 10)).toEqual({ state: "confirmed", confirmations: 10 });
    expect(ingestFinality(t, 99_999n, 10).state).toBe("confirmed");
    expect(ingestFinality({ ...t, final: true }, 90n, 10)).toEqual({ state: "final", confirmations: 1 });
  });

  it("needs both the depth and the network's own finalised block", async () => {
    const c = new FakeChain(60).pay(30, "a", 5n).pay(45, "b", 6n), s = new MemoryIngestStore();
    await run(c, s);
    c.finalizedAt = 29; await run(c, s);
    expect(row(s, "a")!.final).toBe(false); // deep enough, not finalised by the network
    c.finalizedAt = 50; await run(c, s);
    expect([row(s, "a")!.final, row(s, "b")!.final]).toEqual([true, false]); // finalised by the network, 15 deep of 20
    c.finalizedAt = null; c.grow(30); await run(c, s);
    expect(row(s, "b")!.final).toBe(false); // the source cannot say: nothing becomes final
    c.finalizedAt = 50; await run(c, s);
    expect(row(s, "b")!.final).toBe(true);
  });

  it("the second read finds a transfer the source left out, and drops one that is gone", async () => {
    const c = new FakeChain(60).pay(20, "left-out", 5n).pay(21, "phantom", 6n), s = new MemoryIngestStore();
    c.hidden.add("left-out");
    await run(c, s);
    expect([...s.rows.keys()]).toHaveLength(1);
    c.hidden = new Set(["phantom"]); c.finalizedAt = 30;
    const r = await run(c, s);
    expect(row(s, "left-out")).toMatchObject({ final: true });
    expect(row(s, "phantom")).toMatchObject({ final: false, rolledBack: true });
    expect(r.audit).toEqual([{ action: "chain_second_read_differs", fromBlock: "10", toBlock: "25", added: 1, removed: 1 }]);
  });
});

describe("v4 M1: when the chain changes", () => {
  it("rolls back what is gone, reads the new blocks, and writes it down", async () => {
    const c = new FakeChain(60).pay(20, "keep", 5n).pay(50, "gone", 6n).pay(51, "moved", 7n), s = new MemoryIngestStore();
    await run(c, s);
    c.reorg(45, "b").pay(52, "moved", 7n).pay(53, "new", 8n).grow(3);
    const r = await run(c, s);
    expect(r.audit).toEqual([{ action: "chain_reorg_rolled_back", fromBlock: "42", toBlock: "57", transfers: 2, finalTransfers: 0 }]);
    expect(s.audit).toEqual(r.audit);
    expect(row(s, "keep")!.rolledBack).toBe(false);
    expect(row(s, "gone")).toMatchObject({ rolledBack: true, amountBaseUnits: 6n }); // marked, not deleted
    expect(row(s, "moved")).toMatchObject({ rolledBack: false, blockNumber: 52n, blockHash: c.hash(52) });
    expect(row(s, "new")).toMatchObject({ rolledBack: false });
    expect(await run(c, s)).toMatchObject({ added: 0, rolledBack: 0, audit: [] });
  });

  it("does not touch finished transfers when only unfinished blocks change", async () => {
    const c = new FakeChain(60).pay(33, "finished", 5n).pay(39, "open", 6n), s = new MemoryIngestStore();
    await run(c, s, { maxSpan: 1000n }); // one wide read: the only checkpoint before this is the start
    c.finalizedAt = 35; await run(c, s, { maxSpan: 1000n });
    expect(row(s, "finished")!.final).toBe(true);
    c.reorg(38, "b").grow(5);
    expect((await run(c, s, { maxSpan: 1000n })).audit).toEqual([{ action: "chain_reorg_rolled_back", fromBlock: "36", toBlock: "57", transfers: 1, finalTransfers: 0 }]);
    expect(row(s, "finished")).toMatchObject({ final: true, rolledBack: false });
  });

  it("a change below a finished block is still caught, and says how many finished transfers it hit", async () => {
    const c = new FakeChain(60).pay(33, "finished", 5n), s = new MemoryIngestStore();
    c.finalizedAt = 35; await run(c, s); await run(c, s);
    c.reorg(12, "b").grow(5); c.finalizedAt = 11;
    const r = await run(c, s);
    expect(r.audit[0]).toMatchObject({ action: "chain_reorg_rolled_back", transfers: 1, finalTransfers: 1 });
    expect(row(s, "finished")).toMatchObject({ final: false, rolledBack: true });
    expect(r.state.finalTo).toBeLessThan(33n);
  });

  it("a transfer whose own block still holds is not rolled back, however far apart the saved blocks are", async () => {
    const c = new FakeChain(60).pay(14, "first", 1n).pay(20, "older", 5n).pay(24, "newer", 6n).pay(30, "last", 7n), s = new MemoryIngestStore();
    c.finalizedAt = 35; await run(c, s, { maxSpan: 1000n }); await run(c, s, { maxSpan: 1000n }); // nothing saved between the start and block 35
    c.reorg(22, "b").pay(23, "newer", 6n).grow(5); c.finalizedAt = 21;
    const r = await run(c, s, { maxSpan: 1000n });
    expect(r.audit[0]).toMatchObject({ fromBlock: "21", transfers: 2, finalTransfers: 2 });
    for (const name of ["first", "older"]) expect(row(s, name)).toMatchObject({ final: true, rolledBack: false });
    expect(row(s, "last")!.rolledBack).toBe(true);
    expect(row(s, "newer")).toMatchObject({ rolledBack: false, final: false, blockNumber: 23n });
    expect(await run(c, s, { maxSpan: 1000n })).toMatchObject({ added: 0, rolledBack: 0 });
  });

  it("a source that is behind is not a changed chain", async () => {
    const c = new FakeChain(60).pay(50, "a", 5n), s = new MemoryIngestStore();
    await run(c, s);
    const slow = new FakeChain(40);
    const saved = s.state;
    expect(await run(slow, s)).toMatchObject({ behind: true, rolledBack: 0, caughtUp: false });
    expect(s.state).toBe(saved);
  });

  it("saves nothing from a read during which the chain changed", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n), s = new MemoryIngestStore();
    let once = true;
    c.before = (m) => { if (m === "eth_getLogs" && once) { once = false; c.reorg(15, "b"); } };
    await expect(run(c, s)).rejects.toThrow("the chain changed during a read");
    expect(s.state).toBeNull();
    expect(await run(c, s)).toMatchObject({ added: 0, caughtUp: true });
  });

  it("random chains: after any mix of growth and changes, the store equals the chain", async () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    for (let world = 0; world < 25; world++) {
      const c = new FakeChain(40), s = new MemoryIngestStore();
      let truth: { name: string; block: number; amount: bigint }[] = [], id = 0;
      c.finalizedAt = 0;
      for (let step = 0; step < 12; step++) {
        if (rnd(3) === 0) {
          const from = Math.max(c.finalizedAt! + 1, c.head - rnd(18));
          c.reorg(from, `w${world}s${step}`); truth = truth.filter((t) => t.block < from);
        }
        const before = c.head;
        c.grow(1 + rnd(30));
        for (let k = rnd(4); k > 0; k--) { const t = { name: `w${world}-${id++}`, block: before + 1 + rnd(c.head - before), amount: BigInt(1 + rnd(1e9)) }; c.pay(t.block, t.name, t.amount); truth.push(t); }
        await run(c, s, { maxSpan: BigInt(1 + rnd(40)), keepCheckpoints: 6 });
        c.finalizedAt = Math.max(c.finalizedAt!, c.head - 19 - rnd(10));
        const active = [...s.rows.values()].filter((r) => !r.rolledBack);
        expect(active.map((r) => `${r.txHash}|${r.blockHash}|${r.amountBaseUnits}`).sort())
          .toEqual(truth.filter((t) => t.block <= c.head - 2 && t.block >= 10).map((t) => `${txHash(t.name)}|${c.hash(t.block)}|${t.amount}`).sort());
        expect(s.audit.every((a) => a.action === "chain_reorg_rolled_back" && a.finalTransfers === 0)).toBe(true);
      }
    }
  });
});

describe("v4 M1: the saved stream", () => {
  it("two workers cannot both save", async () => {
    const c = new FakeChain(60).pay(20, "a", 5n), s = new MemoryIngestStore();
    await Promise.allSettled([run(c, s), run(c, s)]).then((r) => {
      expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(StreamMovedError);
    });
    await run(c, s);
    expect(s.rows.size).toBe(1);
  });

  it("checkpoints stay few, newest first, reach back, and keep the final one", () => {
    let list: { number: bigint; hash: string }[] = [];
    for (let n = 1; n <= 500; n++) list = withCheckpoint(list, { number: BigInt(n), hash: `h${n}` }, 100n, 12);
    expect(list.length).toBeLessThanOrEqual(12);
    expect(list[0].number).toBe(500n);
    expect(list.some((c) => c.number <= 100n)).toBe(true);
    expect([...list].sort((a, b) => Number(b.number - a.number))).toEqual(list);
  });
});
