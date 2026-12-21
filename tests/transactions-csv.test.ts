import { describe, expect, it } from "vitest";
import { TRANSACTIONS_CSV_HEADER, baseUnitsToDecimal, minorToDecimal, transactionsCsv, type TransactionsCsvRow } from "@/lib/clearline/merchant/transactions-csv";

const row = (over: Partial<TransactionsCsvRow> = {}): TransactionsCsvRow => ({
  orderId: "ORD-1", entityId: "sg-main", decision: "matched", invoiceMinor: "115000", currency: "USD", pendingTransfers: 0, ageDays: 3, differenceTypes: [],
  transfers: [{ network: "ethereum", txHash: "0xabc", symbol: "USDC", from: "0xfrom", to: "0xto", toLabel: "Collections – ETH" }],
  received: [{ symbol: "USDC", text: "1,150.00 USDC", baseUnits: "1150000000", decimals: 6, usd: { usdMinor: "115000", note: "USD at 1 per USDC from ecb recorded 2026-12-01" } }],
  ...over,
});
const cells = (csv: string, n = 1) => csv.split("\r\n")[n].split(",");
const col = (name: (typeof TRANSACTIONS_CSV_HEADER)[number]) => TRANSACTIONS_CSV_HEADER.indexOf(name);

describe("transactions CSV (v4 M3b Export CSV)", () => {
  it("writes the header and one row per payment with exact token and USD amounts", () => {
    const csv = transactionsCsv([row()]);
    expect(csv.split("\r\n")[0]).toBe(TRANSACTIONS_CSV_HEADER.join(","));
    const c = cells(csv);
    expect(c[col("status")]).toBe("Matched");
    expect(c[col("finality")]).toBe("Final");
    expect(c[col("amount")]).toBe("1150.000000");
    expect(c[col("amount_base_units")]).toBe("1150000000");
    expect(c[col("decimals")]).toBe("6");
    expect(c[col("usd")]).toBe("1150.00");
    expect(c[col("invoice_amount")]).toBe("1150.00");
    expect(c[col("to_wallets")]).toBe("Collections – ETH");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("keeps amounts beyond 2^53 exact (bigint, never a float)", () => {
    const big = "9007199254740993123456789"; // > 2^53 base units, 18 decimals
    const c = cells(transactionsCsv([row({ received: [{ symbol: "USDC", text: "x", baseUnits: big, decimals: 18, usd: { usdMinor: null, note: "No recorded USDC/USD rate" } }] })]));
    expect(c[col("amount")]).toBe("9007199.254740993123456789");
    expect(c[col("amount_base_units")]).toBe(big);
    expect(c[col("usd")]).toBe("");
    expect(c[col("usd_source")]).toBe("No recorded USDC/USD rate");
  });

  it("lists several tokens without adding them together", () => {
    const c = transactionsCsv([row({ received: [
      { symbol: "USDC", text: "1.00 USDC", baseUnits: "1000000", decimals: 6, usd: { usdMinor: "100", note: "a" } },
      { symbol: "USDT", text: "2.50 USDT", baseUnits: "2500000", decimals: 6, usd: { usdMinor: null, note: "b" } },
    ] })]).split("\r\n")[1];
    expect(c).toContain("1.000000 USDC | 2.500000 USDT");
    expect(c).toContain("1.00 | ");
  });

  it("neutralises formula-like text and quotes commas", () => {
    const c = transactionsCsv([row({ orderId: "=HYPERLINK(\"x\")", entityId: "a,b" })]).split("\r\n")[1];
    expect(c.startsWith(`"'=HYPERLINK(""x"")"`)).toBe(true);
    expect(c).toContain(`"a,b"`);
  });

  it("says Pending with the count and leaves an unknown invoice amount empty (never 0)", () => {
    const c = cells(transactionsCsv([row({ pendingTransfers: 2, invoiceMinor: null, decision: "suggested_for_review" })]));
    expect(c[col("finality")]).toBe("Pending (2)");
    expect(c[col("status")]).toBe("Needs review");
    expect(c[col("invoice_amount")]).toBe("");
  });

  it("converts minor and base units exactly, negatives and small values too", () => {
    expect(minorToDecimal("5")).toBe("0.05");
    expect(minorToDecimal("-123456")).toBe("-1234.56");
    expect(baseUnitsToDecimal("1", 6)).toBe("0.000001");
    expect(baseUnitsToDecimal("42", 0)).toBe("42");
    expect(() => baseUnitsToDecimal("1.5", 6)).toThrow();
  });
});
