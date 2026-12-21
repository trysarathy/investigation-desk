import { describe, expect, it } from "vitest";
import { receivedBySymbol, usdValueOf } from "@/lib/clearline/merchant/received-amount";

const at = "2026-12-01T02:14:22Z";
describe("v4 M3b received amount + USD from a recorded rate only", () => {
  it("sums base units exactly beyond 2^53 and formats token units", () => {
    const [l] = receivedBySymbol([
      { symbol: "USDC", amountBaseUnits: "9007199254740993", decimals: 6, timestamp: at },
      { symbol: "USDC", amountBaseUnits: 7n, decimals: 6, timestamp: at },
    ]);
    expect(l.baseUnits).toBe(9007199254741000n);
    expect(l.text).toBe("9,007,199,254.741 USDC");
  });
  it("scales mixed decimals of one symbol exactly and keeps symbols apart", () => {
    const ls = receivedBySymbol([
      { symbol: "USDT", amountBaseUnits: "1000000", decimals: 6, timestamp: at },
      { symbol: "USDT", amountBaseUnits: "500000000000000000", decimals: 18, timestamp: "2026-12-01T03:00:00Z" },
      { symbol: "USDC", amountBaseUnits: "2487600000", decimals: 6, timestamp: at },
    ]);
    expect(ls.map((x) => x.symbol)).toEqual(["USDT", "USDC"]);
    expect(ls[0].baseUnits).toBe(1500000000000000000n);
    expect(ls[0].decimals).toBe(18);
    expect(ls[0].text).toBe("1.50 USDT");
    expect(ls[0].at).toBe("2026-12-01T03:00:00Z");
    expect(ls[1].text).toBe("2,487.60 USDC");
  });
  it("never assumes a 1:1 peg: no rate → no USD value", () => {
    const [l] = receivedBySymbol([{ symbol: "USDC", amountBaseUnits: "980000000", decimals: 6, timestamp: at }]);
    const v = usdValueOf(l, [{ pair: "USDC/SGD", rate: "1.3400", source: "x", timestamp: at }]);
    expect(v.status).toBe("needs_rate");
  });
  it("uses the latest recorded rate at or before the payment, within 24 h, and names its source", () => {
    const [l] = receivedBySymbol([{ symbol: "USDC", amountBaseUnits: "980000000", decimals: 6, timestamp: at }]);
    const v = usdValueOf(l, [
      { pair: "USDC/USD", rate: "0.9990", source: "old", timestamp: "2026-11-29T00:00:00Z" },
      { pair: "USDC/USD", rate: "0.9998", source: "close", timestamp: "2026-11-30T16:00:00Z" },
      { pair: "USDC/USD", rate: "1.5000", source: "after", timestamp: "2026-12-01T05:00:00Z" },
    ]);
    expect(v).toEqual({ status: "rated", usdMinor: 97980n, rate: "0.9998", source: "close", rateAt: "2026-11-30T16:00:00Z" });
  });
  it("refuses to choose between two disagreeing rates at the same instant", () => {
    const [l] = receivedBySymbol([{ symbol: "USDT", amountBaseUnits: "1000000", decimals: 6, timestamp: at }]);
    const ts = "2026-12-01T00:00:00Z";
    expect(usdValueOf(l, [{ pair: "USDT/USD", rate: "1.0000", source: "a", timestamp: ts }, { pair: "USDT/USD", rate: "0.9990", source: "b", timestamp: ts }]).status).toBe("needs_rate");
    expect(usdValueOf(l, [{ pair: "USDT/USD", rate: "1.0000", source: "b", timestamp: ts }, { pair: "USDT/USD", rate: "1.0", source: "a", timestamp: ts }])).toMatchObject({ status: "rated", source: "a", usdMinor: 100n });
  });
});
