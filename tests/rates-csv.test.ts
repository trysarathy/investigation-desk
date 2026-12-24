import { describe, expect, it } from "vitest";
import { RATES_CSV_HEADER, ratesCsvRows } from "../src/lib/clearline/merchant/rates-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const name = (id: string) => (id === "ENT-1" ? "Fictional Pte Ltd" : undefined);

describe("Recorded exchange rates CSV rows (B163)", () => {
  it("screen order, token and currency split, exact rate, UTC time, All entities", () => {
    const rows = ratesCsvRows([
      { pair: "USDT/SGD", rate: "1.340000000001", source: "Fictional Bank, closing price", observedAt: "2026-11-10T08:00:00+08:00", entityId: "ENT-1" },
      { pair: "USDC/USD", rate: "0.9998", source: "Fictional feed", observedAt: "2026-11-09T00:00:00.000Z", entityId: null },
      { pair: "USDC/EUR", rate: "0.91", source: "Fictional feed", observedAt: "2026-11-08T00:00:00.000Z", entityId: "ENT-GONE" },
    ], name);
    expect(rows[0]).toEqual([...RATES_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["2026-11-10T00:00:00.000Z", "USDT", "SGD", "1.340000000001", "Fictional Bank, closing price", "ENT-1", "Fictional Pte Ltd"],
      ["2026-11-09T00:00:00.000Z", "USDC", "USD", "0.9998", "Fictional feed", "", "All entities"],
      ["2026-11-08T00:00:00.000Z", "USDC", "EUR", "0.91", "Fictional feed", "ENT-GONE", "ENT-GONE"],
    ]);
  });
  it("no rates is the header only", () => {
    expect(ratesCsvRows([], name)).toEqual([[...RATES_CSV_HEADER]]);
  });
  it("a source that starts like a formula is made safe by the caller; a comma stays in one cell", () => {
    const [, r] = ratesCsvRows([{ pair: "USDT/SGD", rate: "1.34", source: "=HYPERLINK(\"x\"), bank", observedAt: "2026-11-10T00:00:00Z", entityId: null }], name);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/,=HYPERLINK/);
    expect(line.split(",").length).toBeGreaterThan(7); // the comma is inside a quoted cell
    expect(line).toContain("\"");
  });
});
