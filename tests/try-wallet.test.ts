import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RecordingChainClient, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import type { ChainTransferFact, IncomingOutcome } from "@/lib/clearline/merchant/chain/model";
import { USDC_ETHEREUM } from "@/lib/clearline/merchant/config";
import { TRY_MAX_ROWS, tryWalletCsv, tryWalletResult, unreadableMessage, type TryWalletResult } from "@/lib/clearline/onboarding/try-wallet";
import { networksToRead, TRY_NOT_CONFIGURED, TRY_TOO_MANY, tryWalletClientFromEnv, tryWalletResponse } from "@/server/try-wallet";

// v4 M4 "Try with a real wallet". Fictional addresses and hashes; no network.
const ETH = "0x" + "ab12cd34ef".repeat(4), NOW = Date.parse("2026-12-21T00:00:00Z"), yes = async () => true;
const rec = (n: number, amount: string, timestamp: string, confirmations = 500) => ({ network: "ethereum", txHash: "0x" + String(n).padStart(64, "0"), logIndex: 0, tokenContract: USDC_ETHEREUM, from: "0x" + "1".repeat(40), to: ETH, amountBaseUnits: amount, decimals: 6, block: 100 + n, timestamp, confirmations });
const client = new RecordingChainClient({ label: "Test mode · illustrative data", transfers: [
  rec(1, "9007199254740993000001", "2026-12-10T00:00:00Z"), rec(2, "2500000", "2026-12-20T23:59:00Z", 2), rec(3, "1000000", "2026-10-01T00:00:00Z"),
] }, { now: new Date(NOW).toISOString() });
const run = (body: unknown, c: VerifyChainClient | null = client, limit = yes) => tryWalletResponse(body, c, limit, { now: NOW, env: {} });
const fact = (i: number, o: Partial<ChainTransferFact> = {}): ChainTransferFact => ({ network: "ethereum", txHash: `0x${i}`, logIndex: 0, tokenContract: USDC_ETHEREUM, symbol: "USDC", from: "0xf", to: ETH, amountBaseUnits: 1n, decimals: 6, blockNumber: 1n, timestamp: "2026-12-10T00:00:00Z", confirmations: 99n, finalised: true, evidence: [], ...o });
const view = (outcome: IncomingOutcome) => tryWalletResult({ address: ETH, days: 30, from: "a", to: "b", reads: [{ network: "ethereum", outcome }], notRead: [] });

describe("tryWalletResponse", () => {
  it("shows the wallet's transfers in the period, newest first, with exact amounts and finality", async () => {
    const res = await run({ address: ETH, days: 30 });
    expect(res.status).toBe(200);
    const r = await res.json() as TryWalletResult;
    expect(r.transfers.map((t) => [t.amount, t.final])).toEqual([["2.50", false], ["9007199254740993.000001", true]]);
    expect(r.totals).toEqual([{ network: "ethereum", symbol: "USDC", amount: "9007199254740995.500001", transfers: 2 }]); // beyond 2^53
    expect(r).toMatchObject({ total: 2, notFinal: 1, notRead: ["Base", "Polygon", "Arbitrum One"] });
  });
  it("refuses a bad address, a bad period and extra fields before anything is counted or read", async () => {
    const limit = vi.fn(yes), read = vi.fn(), c = { mode: "live", incoming: read, transfer: read } as unknown as VerifyChainClient;
    for (const b of [{ address: "hello", days: 30 }, { address: ETH, days: 365 }, { address: ETH }, { address: ETH, days: 30, orgId: "x" }, { address: USDC_ETHEREUM, days: 7 }, null]) expect((await run(b, c, limit)).status).toBe(400);
    expect(limit).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it("says so when chain reads are off, and never uses a recording as a real wallet", async () => {
    const res = await run({ address: ETH, days: 7 }, null);
    expect([res.status, (await res.json()).error.message]).toEqual([503, TRY_NOT_CONFIGURED]);
    expect(tryWalletClientFromEnv({ CLEARLINE_CHAIN_RECORDING: "x.json" } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
  it("checks the hourly limit before the first chain read", async () => {
    const read = vi.fn(), res = await run({ address: ETH, days: 7 }, { mode: "live", incoming: read, transfer: read } as unknown as VerifyChainClient, async () => false);
    expect([res.status, (await res.json()).error.message]).toEqual([429, TRY_TOO_MANY]);
    expect(read).not.toHaveBeenCalled();
  });
  it("one chain failing never hides another, and is never shown as no transfers", async () => {
    const c = { mode: "live", transfer: vi.fn(), incoming: async (n: string) => { if (n === "base") throw new Error("https://key.example/secret"); return client.incoming("ethereum", ETH, 0, NOW); } } as unknown as VerifyChainClient;
    const res = await tryWalletResponse({ address: ETH, days: 90 }, c, yes, { now: NOW, env: { CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://rpc.example" } });
    const text = await res.text(), r = JSON.parse(text) as TryWalletResult;
    expect(r.networks.map((k) => [k.name, k.ok])).toEqual([["Ethereum", true], ["Base", false]]);
    expect(r.networks[1].message).toContain("Nothing is counted");
    expect(text).not.toContain("secret");
  });
});

it("reads only the EVM chains that are switched on and have an address to read from", () => {
  expect(networksToRead("tron", {})).toEqual({ read: ["tron"], notRead: [] });
  expect(networksToRead("ethereum", { CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://rpc.example", CLEARLINE_CHAIN_POLYGON: "1" })).toEqual({ read: ["ethereum", "base"], notRead: ["polygon", "arbitrum_one"] });
});

it("leaves out zero-value spam and a repeated log, and counts look-alikes and unconfirmed transactions apart", () => {
  const r = view({ status: "ok", evidence: [], transfers: [fact(1), fact(1), fact(2, { amountBaseUnits: 0n })], nonMatching: [{ network: "ethereum", txHash: "0x9", contract: "0xbad", reason: "x", evidence: [] }], unresolved: [{ txHash: "0x8", status: "unavailable", reason: "x" }] as never });
  expect(r).toMatchObject({ total: 1, lookalikes: 1, unresolved: 1, networks: [{ transfers: 1 }] });
});

it("caps the rows, never the totals", () => {
  const r = view({ status: "ok", evidence: [], nonMatching: [], unresolved: [], transfers: Array.from({ length: TRY_MAX_ROWS + 5 }, (_, i) => fact(i)) });
  expect([r.transfers.length, r.total, r.totals[0].transfers, r.totals[0].amount]).toEqual([TRY_MAX_ROWS, TRY_MAX_ROWS + 5, TRY_MAX_ROWS + 5, "0.000505"]);
});

it("explains a wallet that is too busy, without the provider's words", () => {
  expect(unreadableMessage("tron", "more than 50 pages of transfers in the window; narrow the window")).toContain("Choose a shorter period");
  expect(unreadableMessage("ethereum", "ETHEREUM_RPC_URL is not set")).toBe("Ethereum could not be read just now. Nothing is counted for it; try again in a minute.");
});

it("exports the rows with exact base units", async () => {
  const csv = tryWalletCsv((await (await run({ address: ETH, days: 30 })).json()).transfers).split("\r\n");
  expect(csv).toHaveLength(4);
  expect(csv[2]).toContain(",USDC,");
  expect(csv[2]).toContain(",9007199254740993.000001,9007199254740993000001,101,500,yes");
});
