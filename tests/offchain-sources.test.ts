import { describe, expect, it } from "vitest";
import { notConnectedAdapter, OffchainNotConnected, offchainKey, parseOffchainCsv } from "@/lib/clearline/offchain/sources";

// Fictional rows only. Decimals come from the caller (the issuer-contract list), never from this module.
const decimals = new Map([["USDC", 6], ["USDT", 6]]);
const read = (text: string) => parseOffchainCsv(text, { kind: "custodian", source: "Vault 3 (fictional)", decimals });
const HEAD = "Transaction ID,Vault,Direction,Asset,Amount,Network,Tx Hash,Counterparty,Created At";

describe("offchain CSV (B238)", () => {
  it("reads a custodian file into exact base units, keeping the raw line", () => {
    const r = read(`${HEAD}\ntx-1,Vault 3,Incoming,usdc,1250.5,Base,0xabc,0xdef,2026-11-03T09:15:00Z\ntx-2,Vault 3,withdrawal,USDT,0.000001,,,,2026-11-04T10:00:00+08:00\n`);
    expect(r.errors).toEqual([]);
    expect(r.transfers).toHaveLength(2);
    expect(r.transfers[0]).toMatchObject({ externalId: "tx-1", direction: "in", symbol: "USDC", amountBaseUnits: "1250500000", network: "base", txHash: "0xabc", counterparty: "0xdef" });
    expect(r.transfers[0].raw["Amount"]).toBe("1250.5");
    expect(r.transfers[1]).toMatchObject({ direction: "out", amountBaseUnits: "1", network: null, txHash: null });
  });

  it("is exact beyond 2^53", () => {
    const r = read(`${HEAD}\ntx-1,V,in,USDC,123456789012345.123456,,,,2026-11-03T09:15:00Z\n`);
    expect(r.transfers[0].amountBaseUnits).toBe("123456789012345123456");
  });

  it("refuses the whole file when a needed column is missing, naming the accepted names", () => {
    const r = read("ID,Vault,Asset,Amount,Time\ntx-1,V,USDC,1,2026-11-03T09:15:00Z\n");
    expect(r.transfers).toEqual([]);
    expect(r.errors).toEqual(["No direction column. Use one of: direction, type."]);
  });

  it("leaves out bad rows by line and reads the rest", () => {
    const r = read([HEAD,
      "a,V,in,USDC,1,,,,2026-11-03T09:15:00Z",
      "b,V,sideways,USDC,1,,,,2026-11-03T09:15:00Z",
      "c,V,in,DAI,1,,,,2026-11-03T09:15:00Z",
      "d,V,in,USDC,\"1,000.00\",,,,2026-11-03T09:15:00Z",
      "e,V,in,USDC,1.1234567,,,,2026-11-03T09:15:00Z",
      "f,V,in,USDC,-5,,,,2026-11-03T09:15:00Z",
      "g,V,in,USDC,0,,,,2026-11-03T09:15:00Z",
      "h,V,in,USDC,1,,,,2026-11-03",
      "i,V,in,USDC,1,Dogechain,,,2026-11-03T09:15:00Z",
      "a,V,in,USDC,2,,,,2026-11-03T09:15:00Z",
    ].join("\n"));
    expect(r.transfers.map((t) => t.externalId)).toEqual(["a"]);
    expect(r.errors).toHaveLength(9);
    expect(r.errors[0]).toBe('Line 3: direction "sideways" is not in or out.');
    expect(r.errors[1]).toBe('Line 4: token "DAI" is not on the token list.');
    expect(r.errors.at(-1)).toBe('Line 11: id "a" appears twice in the file; the first is kept.');
  });

  it("keys a movement by kind, source and id, so a second upload of the same file is the same rows", () => {
    const text = `${HEAD}\ntx-1,V,in,USDC,1,,,,2026-11-03T09:15:00Z\n`;
    expect(read(text).transfers.map(offchainKey)).toEqual(read(text).transfers.map(offchainKey));
    expect(offchainKey(read(text).transfers[0])).toBe("custodian|Vault 3 (fictional)|tx-1");
  });
});

describe("not-connected adapter (B238)", () => {
  it("says it is not connected and reads nothing", async () => {
    const a = notConnectedAdapter("exchange", "Exchange (fictional)");
    expect(a.status()).toEqual({ connected: false, words: "Exchange connection is not built yet. Upload its transaction history as a CSV instead." });
    await expect(a.fetchSince(null)).rejects.toBeInstanceOf(OffchainNotConnected);
  });
});
