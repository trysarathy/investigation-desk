/**
 * Production (Vercel Hobby, CLEARLINE_CHAIN_LIVE=1, ETHEREUM_RPC_URL on a free tier, no TRON key): "Run reconciliation"
 * for ENT-SG-SYN returned HTTP 504 every time. Each Ethereum deposit address is listed from a day before its order to
 * now (weeks of blocks); a free tier refuses eth_getLogs over more than a few blocks, so the reader halves its span and
 * spends up to 400 requests at 5/s (about 80 s) per address, one address after another, with no deadline anywhere.
 *
 * With the run's budget every read has a deadline and all reads share a total, so the run finishes in time; what was
 * not read is "unavailable" with the reason "chain unavailable — retried next run". A read cut off at its deadline stops
 * sending requests. A missing TRON reader stays an immediate "unavailable" with its own reason.
 * A fake provider (no network) answers like a free tier: real time, real rate limiter.
 */
import { describe, expect, it } from "vitest";
import {
  BudgetedChainClient, CHAIN_RETRIED_NEXT_RUN, EthereumReader, MemoryChainFactCache, RealChainClient, cancellableTransport, systemRuntime,
  type HttpRequest, type HttpResponse, type HttpTransport,
} from "@/lib/clearline/merchant/chain";
import { guardRealFetch } from "./chain-helpers";

guardRealFetch();

const HEAD = 24_000_000;
const HEAD_TS = Math.floor(Date.UTC(2026, 11, 6) / 1000);
const tsOf = (n: number) => HEAD_TS - (HEAD - n) * 12;
const hex = (n: number) => `0x${n.toString(16)}`;
const reasonOf = (o: object): string | undefined => ("reason" in o && typeof o.reason === "string" ? o.reason : undefined);

/** A free-tier JSON-RPC endpoint: 20 ms a request; eth_getLogs over more than 10 blocks is refused. */
function freeTier() {
  const seen: string[] = [];
  const transport: HttpTransport = async (req: HttpRequest): Promise<HttpResponse> => {
    await new Promise((r) => setTimeout(r, 20));
    const b = JSON.parse(req.body ?? "{}") as { id: number; method: string; params: unknown[] };
    seen.push(b.method);
    const ok = (result: unknown) => ({ status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: b.id, result }) });
    if (b.method === "eth_blockNumber") return ok(hex(HEAD));
    if (b.method === "eth_getBlockByNumber") { const n = b.params[0] === "finalized" ? HEAD - 64 : Number.parseInt(String(b.params[0]), 16); return ok({ number: hex(n), hash: `0x${n.toString(16).padStart(64, "0")}`, timestamp: hex(tsOf(n)) }); }
    if (b.method === "eth_getLogs") {
      const p = b.params[0] as { fromBlock: string; toBlock: string };
      if (Number.parseInt(p.toBlock, 16) - Number.parseInt(p.fromBlock, 16) + 1 > 10)
        return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: "2.0", id: b.id, error: { code: -32600, message: "Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range." } }) };
      return ok([]);
    }
    if (b.method === "eth_getTransactionReceipt") return ok(null);
    return ok(null);
  };
  return { transport, seen };
}

function liveLike() {
  const p = freeTier();
  const reader = new EthereumReader({ transport: cancellableTransport(p.transport), runtime: systemRuntime, cache: new MemoryChainFactCache(), rpcUrl: "https://eth.example.invalid/v2/placeholder" });
  const client = new RealChainClient({ runtime: systemRuntime, ethereum: reader, byNetwork: { ethereum: reader }, missing: { tron: "TRONGRID_API_KEY is not set" } });
  return { ...p, client };
}

const ADDR = (i: number) => `0x${(i + 1).toString(16).padStart(40, "0")}`;
const FROM = Date.UTC(2026, 10, 1) - 86_400_000;

describe("a live run's chain reads finish within the run's budget", () => {
  it("without a budget one Ethereum address listing alone outlasts any function limit", async () => {
    const { client } = liveLike();
    const LATE = Symbol("late");
    const first = await Promise.race([client.incoming("ethereum", ADDR(0), FROM, Date.UTC(2026, 11, 6)), new Promise((r) => setTimeout(() => r(LATE), 3_000))]);
    expect(first).toBe(LATE); // still paging eth_getLogs after 3 s (it would take about 80 s, then still be unavailable)
  }, 10_000);

  it("ENT-SG-SYN's shape (10 Ethereum addresses and transactions, 19 TRON) finishes inside the budget, the rest retried next run", async () => {
    const { client } = liveLike();
    const budgeted = new BudgetedChainClient(client, { totalMs: 2_000, callMs: 500 });
    const t0 = Date.now();
    const eth = [];
    for (let i = 0; i < 10; i++) eth.push(await budgeted.incoming("ethereum", ADDR(i), FROM, Date.UTC(2026, 11, 6)));
    for (let i = 0; i < 10; i++) eth.push(await budgeted.transfer("ethereum", `0x${(i + 1).toString(16).padStart(64, "0")}`));
    const tron = [];
    for (let i = 0; i < 19; i++) tron.push(await budgeted.incoming("tron", `T${"A".repeat(33)}`, FROM, Date.UTC(2026, 11, 6)));
    const took = Date.now() - t0;

    expect(took).toBeLessThan(2_000 + 1_000); // the total, plus scheduling slack: never the ~80 s per address it was
    expect(eth.every((o) => o.status === "unavailable" && reasonOf(o)?.startsWith(CHAIN_RETRIED_NEXT_RUN))).toBe(true);
    expect(eth.some((o) => reasonOf(o)?.includes("took longer than"))).toBe(true); // cut off at its deadline
    expect(eth.some((o) => reasonOf(o)?.includes("were used up"))).toBe(true); // not attempted: the run's chain time was used
    expect(budgeted.stats.timedOut).toBeGreaterThan(0);
    expect(budgeted.stats.notAttempted).toBeGreaterThan(0);
    // a missing TRON reader: an immediate unavailable with its own reason, never a wait
    expect(tron.every((o) => o.status === "unavailable")).toBe(true);
    expect(tron.filter((o) => reasonOf(o) === "TRONGRID_API_KEY is not set").length + tron.filter((o) => reasonOf(o)?.startsWith(CHAIN_RETRIED_NEXT_RUN)).length).toBe(19);
  }, 15_000);

  it("a read cut off at its deadline stops sending requests", async () => {
    const { client, seen } = liveLike();
    const budgeted = new BudgetedChainClient(client, { totalMs: 10_000, callMs: 300 });
    const o = await budgeted.incoming("ethereum", ADDR(0), FROM, Date.UTC(2026, 11, 6));
    expect(o.status).toBe("unavailable");
    const atCut = seen.length;
    await new Promise((r) => setTimeout(r, 600));
    expect(seen.length - atCut).toBeLessThanOrEqual(1); // at most the request already in flight
  }, 10_000);

  it("a read that answers in time is returned as it is, and a read that throws is unavailable", async () => {
    const fast = { mode: "live" as const, incoming: async () => ({ status: "ok" as const, transfers: [], nonMatching: [], unresolved: [], evidence: [] }), transfer: async () => { throw new Error("boom"); } };
    const b = new BudgetedChainClient(fast, { totalMs: 1_000, callMs: 200 });
    expect((await b.incoming("ethereum", ADDR(0), 0, 1)).status).toBe("ok");
    const t = await b.transfer("ethereum", "0x01");
    expect(t).toMatchObject({ status: "unavailable", reason: `${CHAIN_RETRIED_NEXT_RUN} (the read failed)` });
  });
});
