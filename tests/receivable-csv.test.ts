import { describe, expect, it } from "vitest";
import { RECEIVABLE_CSV_HEADER, receivableCsvRows } from "../src/lib/clearline/merchant/receivable-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B151: Close > receivable from the provider "Export CSV". Fictional batches and payments only. */
describe("receivable CSV", () => {
  it("one row per batch in the order given, exact amount in the entity's currency, payments and count, the screen's reason", () => {
    const [head, ...rows] = receivableCsvRows("ENT-1", "2026-11", "SGD", [
      { batchId: "B-2", orderIds: ["ORD-3", "ORD-1"], creditedMinor: "900719925474099312", reason: "In a batch that is not yet verified against a bank line." },
      { batchId: "(no settlement batch)", orderIds: ["ORD-2"], creditedMinor: "5", reason: "In no settlement yet." },
    ]);
    expect(head).toEqual([...RECEIVABLE_CSV_HEADER]);
    // beyond 2^53: never through a float
    expect(rows[0]).toEqual(["ENT-1", "2026-11", "B-2", "SGD", "9007199254740993.12", "ORD-3 ORD-1", "2", "In a batch that is not yet verified against a bank line."]);
    expect(rows[1][4]).toBe("0.05");
    expect(rows[1][2]).toBe("(no settlement batch)");
  });
  it("AED uses two decimals as the screen does; nothing open is the header alone", () => {
    expect(receivableCsvRows("ENT-1", "2026-11", "AED", [{ batchId: "B", orderIds: ["O"], creditedMinor: "1200", reason: "x" }])[1][4]).toBe("12.00");
    expect(receivableCsvRows("ENT-1", "2026-11", "USD", [])).toEqual([[...RECEIVABLE_CSV_HEADER]]);
  });
  it("a batch id that looks like a formula is made safe for a spreadsheet", () => {
    expect(draftCell(receivableCsvRows("E", "2026-11", "USD", [{ batchId: "=1+1", orderIds: [], creditedMinor: "0", reason: "" }])[1][2]).startsWith("\"'=")).toBe(true);
  });
});
