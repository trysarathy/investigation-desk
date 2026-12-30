import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RecordingChainClient, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import type { ChainTransferFact, IncomingOutcome } from "@/lib/clearline/merchant/chain/model";
import { USDC_ETHEREUM } from "@/lib/clearline/merchant/config";
import { TRY_MAX_ROWS, TRY_NO_SOLANA, tryPlaceholder, tryWalletCsv, tryWalletResult, unreadableMessage, type TryWalletResult } from "@/lib/clearline/onboarding/try-wallet";
import { USDC_SOLANA_MINT } from "@/lib/clearline/merchant/chain/networks";
import { networksToRead, solanaTryOn, TRY_NOT_CONFIGURED, TRY_OFF_NOTICE, TRY_OFF_TOUR, tryWalletOn, TRY_TOO_MANY, tryWalletClientFromEnv, tryWalletResponse } from "@/server/try-wallet";

// v4 M4 "Try with a real wallet". Fictional addresses and hashes; no network.
const ETH = "0x" + "ab12cd34ef".repeat(4), NOW = Date.parse("2026-12-21T00:00:00Z"), yes = async () => true;
const rec = (n: number, amount: string, timestamp: string, confirmations = 500) => ({ network: "ethereum", txHash: "0x" + String(n).padStart(64, "0"), logIndex: 0, tokenContract: USDC_ETHEREUM, from: "0x" + "1".repeat(40), to: ETH, amountBaseUnits: amount, decimals: 6, block: 100 + n, timestamp, confirmations });
const client = new RecordingChainClient({ label: "Test mode · illustrative data", transfers: [
  rec(1, "9007199254740993000001", "2026-12-10T00:00:00Z"), rec(2, "2500000", "2026-12-20T23:59:00Z", 2), rec(3, "1000000", "2026-10-01T00:00:00Z"),
] }, { now: new Date(NOW).toISOString() });
const run = (body: unknown, c: VerifyChainClient | null = client, limit = yes) => tryWalletResponse(body, c, limit, { now: NOW });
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
    for (const b of [{ address: "hello", days: 30 }, { address: ETH, days: 90 }, { address: ETH }, { address: ETH, days: 30, orgId: "x" }, { address: USDC_ETHEREUM, days: 7 }, null]) expect((await run(b, c, limit)).status).toBe(400);
    expect(limit).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it("says so when chain reads are off, and never uses a recording as a real wallet", async () => {
    const res = await run({ address: ETH, days: 7 }, null);
    expect([res.status, (await res.json()).error.message]).toEqual([503, TRY_NOT_CONFIGURED]);
    expect(tryWalletClientFromEnv({ CLEARLINE_CHAIN_RECORDING: "x.json" } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
  it("B277: the page and the tour know live reads are off before an address is pasted, on the same switch as the read", () => {
    const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
    expect(tryWalletOn(env({}))).toBe(false);
    expect(tryWalletOn(env({ CLEARLINE_CHAIN_LIVE: "0" }))).toBe(false);
    expect(tryWalletOn(env({ CLEARLINE_CHAIN_RECORDING: "x.json" }))).toBe(false); // a recording is never a real wallet
    expect(tryWalletOn(env({ CLEARLINE_CHAIN_LIVE: "1" }))).toBe(true);
    expect(tryWalletClientFromEnv(env({}))).toBeNull(); // off for the page means refused by the route too
    for (const words of [TRY_OFF_NOTICE, TRY_OFF_TOUR]) { expect(words).toMatch(/not switched on here yet/i); expect(words).not.toMatch(/CLEARLINE_|env|Vercel/); }
  });
  it("checks the hourly limit before the first chain read", async () => {
    const read = vi.fn(), res = await run({ address: ETH, days: 7 }, { mode: "live", incoming: read, transfer: read } as unknown as VerifyChainClient, async () => false);
    expect([res.status, (await res.json()).error.message]).toEqual([429, TRY_TOO_MANY]);
    expect(read).not.toHaveBeenCalled();
  });
  it("a failed read is named, never shown as no transfers, and leaks nothing", async () => {
    const c = { mode: "live", transfer: vi.fn(), incoming: async () => { throw new Error("https://key.example/secret"); } } as unknown as VerifyChainClient;
    const text = await (await run({ address: ETH, days: 7 }, c)).text(), r = JSON.parse(text) as TryWalletResult;
    expect(r.networks).toMatchObject([{ name: "Ethereum", ok: false }]);
    expect(r.networks[0].message).toContain("Nothing is counted");
    expect(text).not.toContain("secret");
  });
});

it("reads Ethereum for a 0x address and names the chains it does not read", () => {
  expect(networksToRead("tron")).toEqual({ read: ["tron"], notRead: [] });
  expect(networksToRead("ethereum")).toEqual({ read: ["ethereum"], notRead: ["base", "polygon", "arbitrum_one"] });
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
  expect(unreadableMessage("ethereum", "eth_getLogs needed more than 200 requests for this window")).toContain("Choose a shorter period");
  expect(unreadableMessage("ethereum", "ETHEREUM_RPC_URL is not set")).toBe("Ethereum could not be read just now. Nothing is counted for it; try again in a minute.");
});

it("exports the rows with exact base units", async () => {
  const csv = tryWalletCsv((await (await run({ address: ETH, days: 30 })).json()).transfers).split("\r\n");
  expect(csv).toHaveLength(4);
  expect(csv[2]).toContain(",USDC,");
  expect(csv[2]).toContain(",9007199254740993.000001,9007199254740993000001,101,500,yes");
});

// v4 M7 (B183): Solana in "Try a real wallet", only where this deployment can read Solana. Fictional address (32 bytes of 7).
describe("Solana in Try a real wallet", () => {
  const SOL = "US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx";
  const sol = fact(1, { network: "solana", txHash: "5".repeat(88), tokenContract: USDC_SOLANA_MINT, from: "F".repeat(43), to: SOL, amountBaseUnits: 12_500_000n, blockNumber: 300_000_000n });
  const live = (incoming = vi.fn(async () => ({ status: "ok", evidence: [], transfers: [sol], nonMatching: [], unresolved: [] }) as IncomingOutcome)) => ({ c: { mode: "live", incoming, transfer: vi.fn() } as unknown as VerifyChainClient, incoming });

  it("is on only with live reads, Solana reads and a Solana RPC URL", () => {
    const on = { CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_SOLANA: "1", SOLANA_RPC_URL: "https://rpc.example" } as unknown as NodeJS.ProcessEnv;
    expect(solanaTryOn(on)).toBe(true);
    for (const k of ["CLEARLINE_CHAIN_LIVE", "CLEARLINE_CHAIN_SOLANA", "SOLANA_RPC_URL"] as const) expect(solanaTryOn({ ...on, [k]: undefined })).toBe(false);
    expect(solanaTryOn({} as NodeJS.ProcessEnv)).toBe(false);
    expect([tryPlaceholder(true), tryPlaceholder(false)]).toEqual(["0x…, T… or a Solana address", "0x… or T…"]);
  });
  it("while off, a Solana address is refused in plain words before anything is counted or read", async () => {
    const limit = vi.fn(yes), { c, incoming } = live();
    const res = await tryWalletResponse({ address: SOL, days: 7 }, c, limit, { now: NOW });
    expect([res.status, (await res.json()).error.message]).toEqual([400, TRY_NO_SOLANA]);
    expect(limit).not.toHaveBeenCalled();
    expect(incoming).not.toHaveBeenCalled();
  });
  it("while on, reads Solana only, with the exact amount, and still refuses the USDC mint itself", async () => {
    const { c, incoming } = live(), opts = { now: NOW, solana: true };
    const r = await (await tryWalletResponse({ address: SOL, days: 7 }, c, yes, opts)).json() as TryWalletResult;
    expect(incoming).toHaveBeenCalledTimes(1);
    expect(incoming.mock.calls[0]).toEqual(["solana", SOL, NOW - 7 * 86_400_000, NOW]);
    expect(r).toMatchObject({ address: SOL, notRead: [], total: 1, totals: [{ network: "solana", symbol: "USDC", amount: "12.50", transfers: 1 }] });
    expect(networksToRead("solana")).toEqual({ read: ["solana"], notRead: [] });
    expect((await tryWalletResponse({ address: USDC_SOLANA_MINT, days: 7 }, c, yes, opts)).status).toBe(400);
    expect(incoming).toHaveBeenCalledTimes(1);
  });
  it("a Solana wallet too busy for the period says choose a shorter one", () => {
    expect(unreadableMessage("solana", "more than 400 transactions in the window; narrow the window")).toContain("Choose a shorter period");
  });
});
