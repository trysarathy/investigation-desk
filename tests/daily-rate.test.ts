/** v4 P3 (B100): reading a typed exchange rate, exactly. */
import { describe, expect, it } from "vitest";
import { instantAt, rateText, readRate, type RateInput } from "@/lib/clearline/merchant/daily-rate";

const base: RateInput = { entityId: "E", symbol: "USDC", currency: "SGD", rate: "1.3500", date: "2026-11-24", time: "00:00", source: "Fictional Bank, closing price" };
const read = (i: Partial<RateInput> = {}) => readRate({ ...base, ...i }, { symbols: ["USDC", "USDT"], utcOffsetMinutes: 480, now: "2026-11-25T00:00:00.000Z" });
const code = (i: Partial<RateInput>) => { const r = read(i); return r.ok ? "ok" : r.code; };

describe("readRate", () => {
  it("counts from the company's own midnight and keeps the digits typed", () => {
    expect(read()).toEqual({ ok: true, value: { entityId: "E", pair: "USDC/SGD", rate: "1.3500", observedAt: "2026-11-23T16:00:00.000Z", source: "Fictional Bank, closing price" } });
    expect(rateText("USDC/SGD", "1.3500")).toBe("1 USDC = 1.3500 SGD");
  });
  it("refuses what is not a rate, a real time, a known token or a named source", () => {
    expect(["0", "0.000", "-1", "1,35", "1e3", "", "1.12345678901"].map((rate) => code({ rate }))).toEqual(Array(7).fill("RATE_INVALID"));
    expect([code({ date: "2026-02-31" }), code({ date: "24/11/2026" }), code({ time: "24:00" }), code({ time: "" })]).toEqual(Array(4).fill("RATE_TIME"));
    expect(code({ date: "2026-11-25", time: "08:01" })).toBe("RATE_FUTURE");
    expect(code({ date: "2026-11-25", time: "08:00" })).toBe("ok");
    expect([code({ symbol: "DOGE" }), code({ currency: "XXX" }), code({ source: "  a " }), code({ source: "stated by the preparer: me" })]).toEqual(["RATE_TOKEN", "RATE_CURRENCY", "RATE_SOURCE", "RATE_SOURCE"]);
  });
  it("handles a half-hour zone", () => { expect(instantAt("2026-11-24", "00:00", 330)).toBe("2026-11-23T18:30:00.000Z"); });
});
