import { describe, expect, it } from "vitest";
import { depthRows, walletCsvRows, walletTab, walletViews, type WalletFact } from "@/lib/clearline/merchant/wallets-view";
import { USDC_ETHEREUM, USDT_ETHEREUM } from "@/lib/clearline/merchant/config";

// v4 M3b Wallets (mockup 06). Fictional addresses.
const A = "0x" + "aa".repeat(20), B = "0x" + "bb".repeat(20), S = "0x" + "cc".repeat(20);
const NOW = Date.parse("2026-12-01T00:00:00Z");
const TOKENS = [{ network: "ethereum", contract: USDC_ETHEREUM, symbol: "USDC" }, { network: "ethereum", contract: USDT_ETHEREUM, symbol: "USDT" }];
let nonce = 0;
const fact = (o: Partial<WalletFact> = {}): WalletFact => ({ network: "ethereum", txHash: `0x${(++nonce).toString(16).padStart(64, "0")}`, logIndex: 0, amountBaseUnits: "1000000", decimals: 6, blockTime: "2026-11-20T00:00:00Z",
  source: "chain_client", entityId: "E1", tokenContract: USDC_ETHEREUM, from: S, to: A, block: 100, readAt: "2026-11-20T01:02:03Z", ...o });
const wallet = (o = {}) => ({ id: "w1", entityId: "E1", network: "ethereum", address: A, label: "Collections – ETH", status: "active", ...o });
const view = (facts: WalletFact[], wallets = [wallet()]) => walletViews({ wallets, facts, tokens: TOKENS, now: NOW });

describe("wallet rows", () => {
  it("sums exactly past 2^53, per token, over the last 30 days only", () => {
    const r = view([fact({ amountBaseUnits: "9007199254740993" }), fact({ amountBaseUnits: "2" }), fact({ tokenContract: USDT_ETHEREUM.toLowerCase(), amountBaseUnits: "1500000", block: 250 }),
      fact({ blockTime: "2026-10-01T00:00:00Z", block: 5 }), fact({ blockTime: "2026-12-02T00:00:00Z", block: 7 })]).listed[0];
    expect(r.amounts30d).toEqual([{ symbol: "USDC", amount: "9,007,199,254.740995" }, { symbol: "USDT", amount: "1.50" }]);
    expect(r).toMatchObject({ transfers30d: 3, transfersAll: 5, lastBlock: 250, tokens: ["USDC", "USDT"], status: "Read 2026-11-20 01:02 UTC", tone: "ok" });
  });

  it("never counts a provider's claim, and counts one transfer read from two sources once", () => {
    const f = fact();
    const r = view([f, { ...f, source: "recorded_fixture" }, fact({ source: "provider_export" })]).listed[0];
    expect(r).toMatchObject({ transfersAll: 1, amounts30d: [{ symbol: "USDC", amount: "1.00" }] });
  });

  it("keeps a token off the issuer list out of the amounts and says so", () => {
    expect(view([fact({ tokenContract: B })]).listed[0]).toMatchObject({ unlisted: 1, tokens: [], amounts30d: [], transfers30d: 0 });
  });

  it("matches EVM addresses without case but another entity's transfer never counts", () => {
    expect(view([fact({ to: A.toUpperCase().replace("0X", "0x") }), fact({ entityId: "E2" })]).listed[0].transfersAll).toBe(1);
  });

  it("puts an unlisted receiver under Deposit addresses, senders under Counterparty wallets, and keeps a removed wallet's history", () => {
    const v = view([fact(), fact({ to: B, block: 101 })], [wallet(), wallet({ id: "w2", address: B, label: "Old", status: "removed" })]);
    expect(v.deposit.map((r) => r.address)).toEqual([B]);
    expect(v.counterparty).toMatchObject([{ address: S, transfersAll: 2, label: null }]);
    expect(v.removed).toMatchObject([{ id: "w2", transfersAll: 1 }]);
  });

  it("never claims a sync: no transfers, and recorded data, say so", () => {
    expect(view([]).listed[0]).toMatchObject({ status: "No transfers read yet", tone: "neutral", lastBlock: null });
    expect(view([fact({ source: "seed_fictional", readAt: null })]).listed[0]).toMatchObject({ status: "Recorded, not live", tone: "neutral" });
  });

  it("falls back to the first tab for an unknown one", () => expect([walletTab("x"), walletTab(null), walletTab("removed")]).toEqual(["listed", "listed", "removed"]));
});

describe("confirmation depth rows", () => {
  const nets = [{ network: "base", confirmationsRequired: 64, enabled: false }, { network: "tron", confirmationsRequired: 19, enabled: true }, { network: "ethereum", confirmationsRequired: 12, enabled: true },
    { network: "arbitrum-one", confirmationsRequired: 64, enabled: false }, { network: "ton", confirmationsRequired: 1, enabled: false }];
  it("states each reader's real finality rule, enabled chains first, and skips a chain no reader covers", () => {
    expect(depthRows(nets)).toEqual([
      { network: "ethereum", floor: "12 blocks", final: "Ethereum's finalized checkpoint", enabled: true },
      { network: "tron", floor: "19 blocks", final: "TRON's solidified block", enabled: true },
      { network: "arbitrum_one", floor: "64 blocks", final: "The node's finalized block", enabled: false },
      { network: "base", floor: "64 blocks", final: "The node's finalized block", enabled: false },
    ]);
  });
  it("an environment override raises a depth and never lowers it", () => {
    expect(depthRows(nets, { CLEARLINE_CHAIN_TRON_CONFIRMATIONS: "40", CLEARLINE_CHAIN_ETHEREUM_CONFIRMATIONS: "3" }).slice(0, 2).map((r) => r.floor)).toEqual(["12 blocks", "40 blocks"]);
  });
});

describe("wallets CSV (Export CSV on the Wallets screen)", () => {
  it("holds the tab's rows with exact, ungrouped amounts and names the amount by direction", () => {
    const v = view([fact({ amountBaseUnits: "9007199254740993" }), fact({ tokenContract: USDT_ETHEREUM.toLowerCase(), amountBaseUnits: "1500000", block: 250 }), fact({ tokenContract: B })]);
    const [head, row] = walletCsvRows("listed", v.listed);
    expect(head).toContain("received_30d");
    expect(row).toEqual(["Collections – ETH", "E1", "ethereum", A, "USDC; USDT", "USDC 9007199254.740993; USDT 1.50", "2", "3", "1", "250", "2026-11-20T00:00:00Z", "", "Read 2026-11-20 01:02 UTC"]);
    expect(walletCsvRows("counterparty", v.counterparty)[0]).toContain("sent_30d");
    expect(walletCsvRows("counterparty", v.counterparty)[1][3]).toBe(S);
    expect(walletCsvRows("removed", v.removed)).toHaveLength(1);
  });
});
