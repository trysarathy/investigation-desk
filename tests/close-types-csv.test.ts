import { describe, expect, it } from "vitest";
import { CLOSE_TYPES_CSV_HEADER, closeTypesCsvRows } from "../src/lib/clearline/merchant/close-types-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B159: Close > "Open exceptions by type" "Export CSV". Fictional exceptions only. */
describe("open exceptions by type CSV", () => {
  it("one row per type in the order given, exact amount, unknown-value count, owners and ids as the screen joins them", () => {
    const [head, ...rows] = closeTypesCsvRows("ENT-1", "2026-11", "SGD", [
      { label: "Underpaid", count: 2, valueMinor: "900719925474099312", valueUnknown: 1, owners: ["Finance", "Operations"], ids: ["EX-2", "EX-1"] },
      { label: "Unidentified payment", count: 1, valueMinor: "5", valueUnknown: 0, owners: ["Operations"], ids: ["EX-3"] },
    ]);
    expect(head).toEqual([...CLOSE_TYPES_CSV_HEADER]);
    // beyond 2^53: never through a float
    expect(rows[0]).toEqual(["ENT-1", "2026-11", "Underpaid", "SGD", "2", "9007199254740993.12", "1", "Finance, Operations", "EX-2 EX-1", ""]);
    expect(rows[1][5]).toBe("0.05");
  });
  it("B168: the oldest open exception of each type is its UTC time (not the screen's days), empty when not known", () => {
    const [, a, b] = closeTypesCsvRows("ENT-1", "2026-11", "USD", [
      { type: "underpaid", label: "Underpaid", count: 1, valueMinor: "100", valueUnknown: 0, owners: [], ids: ["EX-1"] },
      { type: "unidentified", label: "Unidentified payment", count: 1, valueMinor: "100", valueUnknown: 0, owners: [], ids: ["EX-2"] },
    ], { underpaid: "2026-11-03T08:15:00.000Z" });
    expect(a.at(-1)).toBe("2026-11-03T08:15:00.000Z");
    expect(b.at(-1)).toBe("");
  });
  it("nothing open is the header alone; AED uses two decimals as the screen does", () => {
    expect(closeTypesCsvRows("ENT-1", "2026-11", "USD", [])).toEqual([[...CLOSE_TYPES_CSV_HEADER]]);
    expect(closeTypesCsvRows("ENT-1", "2026-11", "AED", [{ label: "x", count: 1, valueMinor: "1200", valueUnknown: 0, owners: [], ids: [] }])[1][5]).toBe("12.00");
  });
  it("a label that looks like a formula is made safe for a spreadsheet", () => {
    expect(draftCell(closeTypesCsvRows("E", "2026-11", "USD", [{ label: "=1+1", count: 0, valueMinor: "0", valueUnknown: 0, owners: [], ids: [] }])[1][2]).startsWith("\"'=")).toBe(true);
  });
});
