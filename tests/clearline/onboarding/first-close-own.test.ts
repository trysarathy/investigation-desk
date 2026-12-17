import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { RecordedChainClient } from "@/lib/clearline/merchant/adapters/chain";
import { USDC_ETHEREUM } from "@/lib/clearline/merchant/config";
import { CHAIN_NOT_CONFIGURED, ownWalletsClientFromEnv, ownWalletsResponse } from "@/server/first-close-own";
import { readBringInStream } from "@/lib/clearline/bring-in-progress";

const ETH = "0x" + "ab12cd34ef".repeat(4);
const rec = new RecordedChainClient({ label: "Test mode · illustrative data", transfers: [
  { network: "ethereum", txHash: "0x" + "a".repeat(64), logIndex: 0, tokenContract: USDC_ETHEREUM, from: "0x" + "1".repeat(40), to: ETH, amountBaseUnits: "5000000", decimals: 6, block: 1, timestamp: "2026-11-02T00:00:00Z", confirmations: 50 },
] });

describe("ownWalletsResponse (POST /api/clearline/first-close/own)", () => {
  it("refuses a bad body, no wallets, and a workspace without chain reads, in plain words", async () => {
    expect(ownWalletsResponse({ wallets: ETH }, rec).status).toBe(400);
    const none = ownWalletsResponse({ wallets: "hello", period: "2026-11" }, rec);
    expect(none.status).toBe(400);
    expect((await none.json()).error.code).toBe("NO_WALLETS");
    const off = ownWalletsResponse({ wallets: ETH, period: "2026-11" }, null);
    expect(off.status).toBe(503);
    expect((await off.json()).error.message).toBe(CHAIN_NOT_CONFIGURED);
  });

  it("streams the real read, then the summary and where to confirm invoices", async () => {
    const res = ownWalletsResponse({ wallets: `${ETH}\nnot-a-wallet`, period: "2026-11" }, rec);
    const stages: string[] = [];
    const end = await readBringInStream(res.body!, (p) => stages.push(String(p.stage)));
    expect(stages).toEqual(["reading_transfers"]);
    expect(end?.status).toBe(200);
    expect(end?.body).toMatchObject({ skippedLines: 1, next: "/control/merchant/uploads", summary: { wallets: 1, transfers: 1, byToken: { USDC: 1 } } });
  });

  it("uses no chain client unless CLEARLINE_CHAIN_LIVE is exactly 1", () => {
    expect(ownWalletsClientFromEnv({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(ownWalletsClientFromEnv({ CLEARLINE_CHAIN_LIVE: "true" } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});
