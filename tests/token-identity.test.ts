import { describe, expect, it } from "vitest";
import { tokenKey, USDC_ETHEREUM, USDT_TRON } from "@/lib/clearline/merchant/config";
import { USDC_SOLANA_MINT } from "@/lib/clearline/merchant/chain/networks";
import { walletViews, type WalletFact } from "@/lib/clearline/merchant/wallets-view";
import { isDuplicatePayment } from "@/lib/clearline/merchant/duplicate-payment";
import { contractCheck } from "@/lib/payments/rail";

// v4 M2 (B177): which token a transfer is, by network and contract. EVM hex ignores case; TRON and Solana base58 never.
// Fictional wallets; the case-swapped contracts below are made up and are not anyone's token.
const swapCase = (s: string) => [...s].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
const FAKE_USDT_TRON = swapCase(USDT_TRON);
const FAKE_USDC_SOLANA = swapCase(USDC_SOLANA_MINT);

describe("tokenKey", () => {
  it("ignores case only on EVM networks", () => {
    expect(tokenKey("ethereum", USDC_ETHEREUM.toUpperCase().replace("0X", "0x"))).toBe(tokenKey("ethereum", USDC_ETHEREUM.toLowerCase()));
    expect(tokenKey("tron", FAKE_USDT_TRON)).not.toBe(tokenKey("tron", USDT_TRON));
    expect(tokenKey("solana", FAKE_USDC_SOLANA)).not.toBe(tokenKey("solana", USDC_SOLANA_MINT));
    expect(tokenKey("tron", USDT_TRON)).toBe(`tron|${USDT_TRON}`);
  });
});

describe("a base58 contract that differs from the real one only in case", () => {
  const NOW = Date.parse("2026-12-01T00:00:00Z");
  const TRON_WALLET = "T" + "A".repeat(33), SOL_WALLET = "So1" + "b".repeat(40);
  const tokens = [{ network: "tron", contract: USDT_TRON, symbol: "USDT" }, { network: "solana", contract: USDC_SOLANA_MINT, symbol: "USDC" }];
  let n = 0;
  const fact = (network: string, to: string, tokenContract: string): WalletFact => ({ network, txHash: `h${++n}`, logIndex: 0, amountBaseUnits: "1000000", decimals: 6,
    blockTime: "2026-11-20T00:00:00Z", source: "chain_client", entityId: "E1", tokenContract, from: "Tsender", to, block: 10 + n, readAt: "2026-11-20T01:00:00Z" });
  const wallets = [{ id: "w1", entityId: "E1", network: "tron", address: TRON_WALLET, label: "TRON", status: "active" },
    { id: "w2", entityId: "E1", network: "solana", address: SOL_WALLET, label: "Solana", status: "active" }];

  it("is never named USDT or USDC on the Wallets screen, and the real one still is", () => {
    const rows = walletViews({ wallets, tokens, now: NOW, facts: [fact("tron", TRON_WALLET, FAKE_USDT_TRON), fact("solana", SOL_WALLET, FAKE_USDC_SOLANA)] }).listed;
    for (const r of rows) expect(r).toMatchObject({ tokens: [], unlisted: 1, amounts30d: [] });
    const real = walletViews({ wallets, tokens, now: NOW, facts: [fact("tron", TRON_WALLET, USDT_TRON), fact("solana", SOL_WALLET, USDC_SOLANA_MINT)] }).listed;
    expect(real.map((r) => r.tokens)).toEqual([["USDT"], ["USDC"]]);
  });

  it("fails the issuer-contract check", () => {
    expect(contractCheck("tron", "USDT", FAKE_USDT_TRON)).toBe("not_canonical");
    expect(contractCheck("tron", "USDT", USDT_TRON)).toBe("canonical");
    expect(contractCheck("ethereum", "USDC", USDC_ETHEREUM.toLowerCase())).toBe("canonical");
  });

  it("is not a copy of a real USDT payment when looking for duplicates", () => {
    const x = (tokenContract: string) => ({ network: "tron", tokenContract, amountBaseUnits: "1000000000" });
    const input = (a: string, b: string) => ({ ruleId: "M4.tolerance.overpayment_beyond_band", ledger: { invoice: { amountMinor: "100000" } },
      transfers: [x(a), x(b)], records: [{ creditedMinor: "100000", receivedBaseUnits: "1000000000" }, { creditedMinor: "100000", receivedBaseUnits: "1000000000" }] });
    expect(isDuplicatePayment(input(USDT_TRON, USDT_TRON), 0n)).toBe(true);
    expect(isDuplicatePayment(input(USDT_TRON, FAKE_USDT_TRON), 0n)).toBe(false);
  });
});
