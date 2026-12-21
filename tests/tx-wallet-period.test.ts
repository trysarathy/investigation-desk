import { describe, expect, it } from "vitest";
import { inDayRange, periodLabel, sameAddress, walletMatches, walletOptions } from "@/lib/clearline/merchant/tx-wallet-period";

const EVM_A = "0x1111111111111111111111111111111111111aBc";

describe("v4 M3b Transactions wallet pill", () => {
  it("compares EVM addresses without case, base58 (Tron, Solana) addresses exactly", () => {
    expect(sameAddress(EVM_A, EVM_A.toLowerCase())).toBe(true);
    expect(sameAddress("TXyzAbc", "txyzabc")).toBe(false);
    expect(sameAddress("TXyzAbc", "TXyzAbc")).toBe(true);
  });
  it("keeps every payment when no wallet is chosen, else only those received at it", () => {
    expect(walletMatches(undefined, [])).toBe(true);
    expect(walletMatches(EVM_A.toUpperCase().replace("0X", "0x"), ["0x9", EVM_A])).toBe(true);
    expect(walletMatches(EVM_A, [])).toBe(false);
  });
  it("lists each receiving address once, by name and chain, sorted", () => {
    const opts = walletOptions([
      { network: "tron", address: "TQ1", label: "Treasury – Tron" },
      { network: "base", address: EVM_A, label: "Collections – Base" },
      { network: "base", address: EVM_A.toLowerCase(), label: "Collections – Base (SG2)" },
    ], (n) => (n === "base" ? "Base" : "Tron"));
    expect(opts).toEqual([{ address: EVM_A, label: "Collections – Base (Base)" }, { address: "TQ1", label: "Treasury – Tron (Tron)" }]);
  });
});

describe("v4 M3b Transactions date pill", () => {
  it("counts the entity's local day, both ends included", () => {
    // 17:00 UTC on 30 Nov is 1 Dec in Singapore (UTC+8)
    expect(inDayRange(["2026-11-30T17:00:00Z"], 480, "2026-12-01", "2026-12-01")).toBe(true);
    expect(inDayRange(["2026-11-30T17:00:00Z"], 0, "2026-12-01", "2026-12-01")).toBe(false);
    expect(inDayRange(["2026-11-01T00:00:00Z"], 0, "2026-11-01", "2026-12-01")).toBe(true);
    expect(inDayRange(["2026-12-01T23:59:59Z"], 0, "2026-11-01", "2026-12-01")).toBe(true);
  });
  it("allows an open end, and leaves out a payment with nothing received when a range is set", () => {
    expect(inDayRange(["2026-10-01T00:00:00Z"], 0, undefined, "2026-11-01")).toBe(true);
    expect(inDayRange(["2026-10-01T00:00:00Z"], 0, "2026-11-01")).toBe(false);
    expect(inDayRange([], 0)).toBe(true);
    expect(inDayRange([], 0, "2026-11-01")).toBe(false);
    expect(inDayRange(["not a time"], 0, "2026-11-01")).toBe(false);
  });
  it("labels the pill like the mockup", () => {
    expect(periodLabel("2026-11-01", "2026-12-01")).toBe("1 Nov – 1 Dec");
    expect(periodLabel("2026-11-01")).toBe("From 1 Nov");
    expect(periodLabel(undefined, "2026-12-01")).toBe("Until 1 Dec");
    expect(periodLabel()).toBe("Any date");
    expect(periodLabel("bad")).toBe("Any date");
  });
});
