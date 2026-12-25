import { describe, expect, it } from "vitest";
import { TRADE_CASES_CSV_HEADER, tradeCasesCsvRows } from "../../src/lib/trade/cases-csv";

const base = { id: "c1", reference: "WW-1", title: "Wool (fictional)", createdAt: "2026-11-01T00:00:00.000Z", lcNumber: "LC-1", amount: "100,000.00 USD", currency: "USD",
  expiryDate: "2026-12-31", documents: 7, findings: 3, openFindings: 1, paid: "partly_paid", exporter: "Wool World (fictional)", importer: null };

describe("Trade cases CSV rows (B190)", () => {
  it("header then one row per case, in order, in the screen's words", () => {
    const r = tradeCasesCsvRows([base, { ...base, id: "c2", reference: "WW-2", amount: null, currency: null, paid: null, lcNumber: null, expiryDate: null }]);
    expect(r[0]).toEqual([...TRADE_CASES_CSV_HEADER]);
    expect(r[1]).toEqual(["WW-1", "Wool (fictional)", "Wool World (fictional)", "", "LC-1", "100,000.00 USD", "USD", "2026-12-31", "7", "3", "1", "Partly paid", "2026-11-01T00:00:00.000Z", "c1"]);
    expect(r[2].slice(4, 8)).toEqual(["", "No terms yet", "", ""]);
    expect(r[2][11]).toBe("");
    expect(r.every((row) => row.length === TRADE_CASES_CSV_HEADER.length)).toBe(true);
  });
  it("no cases: the header only", () => expect(tradeCasesCsvRows([])).toEqual([[...TRADE_CASES_CSV_HEADER]]));
});
