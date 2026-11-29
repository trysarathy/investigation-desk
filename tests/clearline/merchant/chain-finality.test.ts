/**
 * Ledger-grade part 2: the per-chain finality policy (Ethereum finalized checkpoint, TRON solidified block, a depth
 * elsewhere), the states seen → confirmed (n) → final, two-source agreement (2 sources only when both agree) and the
 * live factory's source names. Recorded transports only: any real fetch fails the file.
 */
import { describe, expect, it } from "vitest";
import {
  EthereumReader, FallbackChainReader, MemoryChainFactCache, type RecordedExchange, type TransferOutcome, TronReader, fakeRuntime, finalityPolicyFor,
  finalityStateLabel, finalityStateOf, liveReadersFromEnv, readerRuleFor, recordedTransport, verificationLabel, type ChainReader, type ChainTransferFact,
} from "@/lib/clearline/merchant/chain";
import { MERCHANT_CHAIN_URL_ENVS } from "@/lib/net/outbound-hosts";
import { RPC_URL, guardRealFetch, scenario, txOf } from "./chain-helpers";

guardRealFetch();

const rt = () => fakeRuntime({ startMs: Date.UTC(2026, 0, 15, 10), seed: 7 });
const tronSolid = (n: number): RecordedExchange => ({ match: { method: "POST", path: "/walletsolidity/getnowblock" }, repeat: true, response: { status: 200, body: { blockID: "00".repeat(32), block_header: { raw_data: { number: n } } } } });
const ethFinalized = (n: number): RecordedExchange => ({
  match: { rpcMethod: "eth_getBlockByNumber", rpcParam0: "finalized" }, repeat: true,
  response: { status: 200, body: { jsonrpc: "2.0", id: 1, result: { number: "0x" + n.toString(16), hash: "0x" + "ab".repeat(32), timestamp: "0x6968a000" } } },
});
const tron = (extra: RecordedExchange[], finality?: { kind: "solidified" }) => {
  const transport = recordedTransport([...extra, ...scenario("tron", "normal_transfer").exchanges]);
  return { reader: new TronReader({ transport, runtime: rt(), cache: new MemoryChainFactCache(), apiKey: "test-placeholder-key", ...(finality ? { finality } : {}) }), transport };
};
const eth = (extra: RecordedExchange[], finality?: { kind: "finalized_tag" }) => {
  const transport = recordedTransport([...extra, ...scenario("ethereum", "normal_transfer").exchanges]);
  return { reader: new EthereumReader({ transport, runtime: rt(), cache: new MemoryChainFactCache(), rpcUrl: RPC_URL, ...(finality ? { finality } : {}) }), transport };
};
const one = (o: TransferOutcome): ChainTransferFact => { if (o.status !== "ok" || o.transfers.length !== 1) throw new Error(`unexpected ${o.status}`); return o.transfers[0]; };

describe("the finality policy per network", () => {
  it("Ethereum = the finalized checkpoint, TRON = the solidified block, any other network = a confirmation depth", () => {
    expect(finalityPolicyFor("ethereum", 12)).toMatchObject({ kind: "finalized_checkpoint", confirmations: 12, depthSource: "network_config" });
    expect(finalityPolicyFor("tron", 19)).toMatchObject({ kind: "solidified", confirmations: 19 });
    expect(finalityPolicyFor("polygon", 128)).toMatchObject({ kind: "depth", confirmations: 128, rule: "final at 128 confirmations" });
    expect(readerRuleFor("ethereum", { kind: "depth" })).toEqual({ kind: "finalized_tag" });
    expect(readerRuleFor("tron", { kind: "depth" })).toEqual({ kind: "solidified" });
    expect(readerRuleFor("base", { kind: "finalized_tag" })).toEqual({ kind: "finalized_tag" }); // L2s keep their finalized-tag check
  });

  it("the depth is configurable per network by env, and can only be raised (network_config is the floor)", () => {
    expect(finalityPolicyFor("polygon", 128, { CLEARLINE_CHAIN_POLYGON_CONFIRMATIONS: "256" })).toMatchObject({ confirmations: 256, depthSource: "env" });
    expect(finalityPolicyFor("polygon", 128, { CLEARLINE_CHAIN_POLYGON_CONFIRMATIONS: "5" })).toMatchObject({ confirmations: 128, depthSource: "network_config" });
    expect(finalityPolicyFor("polygon", 128, { CLEARLINE_CHAIN_POLYGON_CONFIRMATIONS: "lots" }).confirmations).toBe(128);
    expect(finalityPolicyFor("arbitrum_one", 20, { CLEARLINE_CHAIN_ARBITRUM_ONE_CONFIRMATIONS: "40" }).confirmations).toBe(40);
  });

  it("states: seen → confirmed (n) → final; labels never say chain-verified before final, and say 2 sources only with source_count 2", () => {
    expect(finalityStateLabel(finalityStateOf({ finalised: false, confirmations: 0 }))).toBe("Seen");
    expect(finalityStateLabel(finalityStateOf({ finalised: false, confirmations: 7 }))).toBe("Confirmed (7)");
    expect(finalityStateLabel(finalityStateOf({ finalised: true, confirmations: 70 }))).toBe("Final");
    expect(verificationLabel({ finalised: true, source: "chain_client", sourceCount: 2 })).toBe("chain-verified (2 sources)");
    expect(verificationLabel({ finalised: true, source: "chain_client", sourceCount: 1 })).toBe("chain-verified (1 source)");
    expect(verificationLabel({ finalised: true, source: "chain_client", sourceCount: null })).toBe("chain-verified (1 source)"); // before 0090: never assumed two
    expect(verificationLabel({ finalised: false, source: "chain_client", sourceCount: 2 })).toBe("awaiting finality, not chain-verified yet");
    expect(verificationLabel({ finalised: true, source: "recorded_fixture" })).toBe("recorded fixture, not chain-verified");
    expect(verificationLabel({ finalised: false, source: "provider_export" })).toBe("provider claim, not chain-verified");
  });
});

describe("TRON: final only at the solidified block", () => {
  it("block at or below the solidified block (and deep enough) → final, rule 'solidified'", async () => {
    const { reader, transport } = tron([tronSolid(60_000_010)], { kind: "solidified" });
    const t = one(await reader.getTransfer(txOf("tron", "normal_transfer")));
    expect([t.finalised, t.finalityRule, t.confirmations]).toEqual([true, "solidified", 51n]);
    expect(transport.calls.map((c) => new URL(c.url).pathname)).toContain("/walletsolidity/getnowblock");
  });
  it("51 confirmations but not yet solidified → confirmed, NOT final, not cached", async () => {
    const { reader } = tron([tronSolid(59_999_999)], { kind: "solidified" });
    const t = one(await reader.getTransfer(txOf("tron", "normal_transfer")));
    expect([t.finalised, t.finalityRule, finalityStateLabel(finalityStateOf({ finalised: t.finalised, confirmations: Number(t.confirmations) }))]).toEqual([false, undefined, "Confirmed (51)"]);
  });
  it("solidified block unreadable → stays not final (never assumed)", async () => {
    const { reader } = tron([{ match: { method: "POST", path: "/walletsolidity/getnowblock" }, repeat: true, response: { status: 200, body: {} } }], { kind: "solidified" });
    expect(one(await reader.getTransfer(txOf("tron", "normal_transfer"))).finalised).toBe(false);
  });
  it("without the policy (rc7 readers in tests) the depth rule is unchanged and recorded as 'depth'", async () => {
    const { reader, transport } = tron([]);
    const t = one(await reader.getTransfer(txOf("tron", "normal_transfer")));
    expect([t.finalised, t.finalityRule]).toEqual([true, "depth"]);
    expect(transport.calls.map((c) => new URL(c.url).pathname)).not.toContain("/walletsolidity/getnowblock");
  });
});

describe("Ethereum: final only at the finalized checkpoint, with the confirmation count still shown", () => {
  it("block ≤ the 'finalized' block → final, rule 'finalized_checkpoint', 57 confirmations kept", async () => {
    const { reader } = eth([ethFinalized(21_000_010)], { kind: "finalized_tag" });
    const t = one(await reader.getTransfer(txOf("ethereum", "normal_transfer")));
    expect([t.finalised, t.finalityRule, t.confirmations]).toEqual([true, "finalized_checkpoint", 57n]);
  });
  it("57 confirmations (past the 12 floor) but the finalized checkpoint is below the block → confirmed (57), not final", async () => {
    const { reader } = eth([ethFinalized(20_999_990)], { kind: "finalized_tag" });
    const t = one(await reader.getTransfer(txOf("ethereum", "normal_transfer")));
    expect([t.finalised, Number(t.confirmations)]).toEqual([false, 57]);
  });
  it("the live factory applies the policy: Ethereum readers check the finalized checkpoint, TRON readers the solidified block", async () => {
    const transport = recordedTransport([ethFinalized(20_999_990), ...scenario("ethereum", "normal_transfer").exchanges]);
    const r = liveReadersFromEnv({ CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1: RPC_URL, TRONGRID_API_KEY: "test-placeholder" }, { transport, runtime: rt() });
    const o = await r.byNetwork!.ethereum!.getTransfer(txOf("ethereum", "normal_transfer"));
    expect(one(o).finalised).toBe(false); // deep by count, not finalized → not final
    expect((r.byNetwork!.tron as TronReader).finality).toBe("solidified");
  });
});

describe("two independent sources", () => {
  const fact = (o: Partial<ChainTransferFact> = {}): ChainTransferFact => ({
    network: "tron", txHash: "aa".repeat(32), logIndex: 0, tokenContract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", symbol: "USDT", from: "TFromFictional", to: "TToFictional",
    amountBaseUnits: 5_000_000n, decimals: 6, blockNumber: 100n, timestamp: "2026-01-15T09:00:00.000Z", confirmations: 30n, finalised: true, finalityRule: "solidified", evidence: [], ...o,
  });
  const src = (host: string, f: ChainTransferFact | null): ChainReader => ({
    network: "tron", provider: host,
    health: async () => ({ ok: true, head: 0n, evidence: { source: "trongrid", host, method: "health", fetchedAt: "2026-01-15T10:00:00.000Z" } }),
    getTransfer: async () => (f ? { status: "ok", transfers: [{ ...f, evidence: [{ source: "trongrid", host, method: "wallet/gettransactioninfobyid", fetchedAt: "2026-01-15T10:00:00.000Z" }] }], nonMatching: [], evidence: [] }
      : { status: "not_found", reason: "no such transaction", evidence: [] }),
    listIncoming: async () => ({ status: "ok", transfers: [], nonMatching: [], unresolved: [], evidence: [] }),
  });
  const pair = (a: ChainReader, b?: ChainReader) => new FallbackChainReader({ primary: a, ...(b ? { fallback: b } : {}), runtime: fakeRuntime() });

  it("both agree on tx hash, token contract, amount, from, to and block → final, 2 sources, both hosts kept", async () => {
    const t = one(await pair(src("tron-a.example.invalid", fact()), src("tron-b.example.invalid", fact())).getTransfer("aa".repeat(32)));
    expect([t.finalised, t.sources, t.sourceHosts]).toEqual([true, 2, ["tron-a.example.invalid", "tron-b.example.invalid"]]);
  });
  for (const [what, patch] of [["amount", { amountBaseUnits: 4_999_999n }], ["recipient", { to: "TToFictionalOther" }], ["sender", { from: "TFromOther" }], ["block", { blockNumber: 101n }], ["token contract", { tokenContract: "TFictionalLookalikeUSDT" }]] as const) {
    it(`they disagree on the ${what} → chain data conflicting, never final`, async () => {
      const o = await pair(src("tron-a.example.invalid", fact()), src("tron-b.example.invalid", fact(patch as Partial<ChainTransferFact>))).getTransfer("aa".repeat(32));
      expect(o.status).toBe("conflicting");
    });
  }
  it("one source only → final on its own reading, labelled 1 source (no `sources: 2`)", async () => {
    const t = one(await pair(src("tron-a.example.invalid", fact())).getTransfer("aa".repeat(32)));
    expect([t.finalised, t.sources]).toEqual([true, undefined]);
    expect(verificationLabel({ finalised: t.finalised, source: "chain_client", sourceCount: t.sources ?? 1 })).toBe("chain-verified (1 source)");
  });

  it("env: CLEARLINE_CHAIN_*_RPC_URL_1/_2 make a two-source reader; the rc7 names still work; the same host twice is ONE source", () => {
    const transport = recordedTransport([]);
    const base = { CLEARLINE_CHAIN_LIVE: "1" };
    const two = liveReadersFromEnv({ ...base, CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1: "https://eth-a.example.invalid/k1", CLEARLINE_CHAIN_ETHEREUM_RPC_URL_2: "https://eth-b.example.invalid/k2",
      CLEARLINE_CHAIN_TRON_RPC_URL_1: "https://tron-a.example.invalid", CLEARLINE_CHAIN_TRON_RPC_URL_2: "https://tron-b.example.invalid" }, { transport });
    expect(two.byNetwork!.ethereum).toBeInstanceOf(FallbackChainReader);
    expect(two.byNetwork!.tron).toBeInstanceOf(FallbackChainReader); // keyless TronGrid-compatible endpoints are allowed with the new names
    const rc7 = liveReadersFromEnv({ ...base, TRONGRID_API_KEY: "test-placeholder", ETHEREUM_RPC_URL: "https://eth-a.example.invalid/k" }, { transport });
    expect(rc7.byNetwork!.tron).toBeInstanceOf(TronReader);
    expect(rc7.byNetwork!.ethereum).toBeInstanceOf(EthereumReader);
    const same = liveReadersFromEnv({ ...base, CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1: "https://eth-a.example.invalid/k1", CLEARLINE_CHAIN_ETHEREUM_RPC_URL_2: "https://eth-a.example.invalid/k2" }, { transport });
    expect(same.byNetwork!.ethereum).toBeInstanceOf(EthereumReader);
    expect(same.singleSource!.ethereum).toBe("both configured sources are on eth-a.example.invalid: not independent, read as one source");
    expect(JSON.stringify(same.singleSource)).not.toMatch(/k1|k2/); // host only, never the key in the path
    expect(liveReadersFromEnv(base, { transport }).missing).toMatchObject({ tron: "TRONGRID_API_KEY is not set" });
    expect(MERCHANT_CHAIN_URL_ENVS).toEqual(expect.arrayContaining(["CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1", "CLEARLINE_CHAIN_ETHEREUM_RPC_URL_2", "CLEARLINE_CHAIN_TRON_RPC_URL_1", "CLEARLINE_CHAIN_TRON_RPC_URL_2"]));
    expect(transport.calls).toEqual([]);
  });
});
