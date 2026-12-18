import { describe, expect, it } from "vitest";
import { RecordedChainClient, type ChainClient } from "@/lib/clearline/merchant/adapters/chain";
import { USDC_ETHEREUM, USDT_ETHEREUM, USDT_TRON } from "@/lib/clearline/merchant/config";
import { monthPeriod, ownWalletEventText, readOwnWallets, type OwnWalletEvent } from "@/lib/clearline/onboarding/own-wallets";
import type { DetectedWallet } from "@/lib/clearline/onboarding/wallets";

const ETH = "0x" + "ab12cd34ef".repeat(4);
const TRON = "TXmplWalletForTestsOnlyAAAAAAAAAAA";
const w = (network: "ethereum" | "tron", address: string): DetectedWallet => ({ input: address, network, address, tokens: [], summary: "" });
let n = 0;
const tx = (network: string, to: string, tokenContract: string, timestamp: string, confirmations = 100) => ({
  network, txHash: `0x${(++n).toString(16).padStart(64, "0")}`, logIndex: 0, tokenContract, from: network === "tron" ? "TSender" : "0x" + "1".repeat(40), to,
  amountBaseUnits: "1250000000", decimals: 6, block: 1000 + n, timestamp, confirmations,
});
const recording = {
  label: "Test mode · illustrative data" as const,
  transfers: [
    tx("ethereum", ETH, USDC_ETHEREUM, "2026-11-03T10:00:00Z"),
    tx("ethereum", ETH, USDT_ETHEREUM, "2026-11-30T23:59:59Z", 3), // not final yet
    tx("ethereum", ETH, USDT_ETHEREUM, "2026-12-01T00:00:00Z"), // next month: left out
    tx("ethereum", ETH, "0x" + "9".repeat(40), "2026-11-10T00:00:00Z"), // not the real USDT/USDC contract
    tx("tron", TRON, USDT_TRON, "2026-11-15T08:00:00Z"),
  ],
};
async function all(it: AsyncGenerator<OwnWalletEvent>) { const out: OwnWalletEvent[] = []; for await (const e of it) out.push(e); return out; }

describe("monthPeriod", () => {
  it("is the UTC calendar month [from, to)", () => {
    expect(monthPeriod("2026-11")).toEqual({ from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" });
    expect(monthPeriod("2026-12")).toEqual({ from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" });
    expect(() => monthPeriod("2026-13")).toThrow(RangeError);
  });
});

describe("readOwnWallets", () => {
  it("reports per-network counts taken from the read, then one summary", async () => {
    const ev = await all(readOwnWallets(new RecordedChainClient(recording), [w("ethereum", ETH), w("tron", TRON)], monthPeriod("2026-11")));
    expect(ev.map((e) => e.stage)).toEqual(["reading_transfers", "reading_transfers", "wallets_read"]);
    expect(ev[0]).toEqual({ stage: "reading_transfers", network: "ethereum", transfers: 3 });
    expect(ev[1]).toEqual({ stage: "reading_transfers", network: "tron", transfers: 1 });
    const last = ev.at(-1)!;
    if (last.stage !== "wallets_read") throw new Error("no summary");
    expect(last.summary).toMatchObject({ wallets: 2, unreadable: 0, transfers: 4, byToken: { USDC: 1, USDT: 2 }, otherContracts: 1, notFinal: 1 });
    expect(ownWalletEventText(last)).toBe("Read 4 transfers into 2 of 2 wallets (1 USDC, 2 USDT). 1 not final yet. 1 from a token contract that is not the real USDT or USDC: shown as a safety alert, never matched.");
  });

  it("says which wallet could not be read and never counts it as empty", async () => {
    const failing: ChainClient = { mode: "live", transfersTo: async () => { throw new Error("provider down"); }, confirmations: async () => null };
    const ev = await all(readOwnWallets(failing, [w("ethereum", ETH)], monthPeriod("2026-11")));
    expect(ev[0]).toEqual({ stage: "wallet_unreadable", network: "ethereum", address: ETH });
    expect(ownWalletEventText(ev[0])).toContain(`Could not read ${ETH} on Ethereum`);
    const last = ev.at(-1)!;
    expect(last.stage === "wallets_read" && last.summary).toMatchObject({ wallets: 1, unreadable: 1, transfers: 0 });
    expect(ownWalletEventText(last)).toBe("Read 0 transfers into 0 of 1 wallet.");
  });
});
