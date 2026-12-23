import { describe, expect, it } from "vitest";
import { BATCHES_CSV_HEADER, batchesCsvRows, type BatchCsvInput } from "../src/lib/clearline/merchant/batches-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B148: Settlement batches "Export CSV". Fictional batches only. */
const b = (o: Partial<BatchCsvInput>): BatchCsvInput => ({
  batchId: "B-1", entityId: "ENT-1", providerDay: "2026-11-24", currency: "SGD",
  grossMinor: "4012345", feesMinor: "-12034", refundsMinor: "0", netMinor: "4000311",
  tied: true, settled: false, bankEvidenceLabel: "Imported, confirmed", bankLineId: "BL-9", ...o,
});

describe("settlement batches CSV", () => {
  it("lists the batches in the order given with exact decimals and the screen's words", () => {
    const [head, ...rows] = batchesCsvRows([b({ batchId: "B-2", tied: false, bankLineId: null, entityId: null }), b({})]);
    expect(head).toEqual([...BATCHES_CSV_HEADER]);
    expect(rows[0]).toEqual(["B-2", "", "2026-11-24", "SGD", "40123.45", "-120.34", "0.00", "40003.11", "Not tied", "Not settled", "Imported, confirmed", ""]);
    expect(rows[1].slice(8)).toEqual(["Tied to the cent", "Not settled", "Imported, confirmed", "BL-9"]);
  });
  it("keeps amounts beyond 2^53 exact; settled says so; no batches is the header alone", () => {
    const big = "90071992547409930001";
    expect(batchesCsvRows([b({ grossMinor: big, settled: true })])[1].slice(4, 10)).toEqual(["900719925474099300.01", "-120.34", "0.00", "40003.11", "Tied to the cent", "Settled"]);
    expect(batchesCsvRows([])).toEqual([[...BATCHES_CSV_HEADER]]);
  });
  it("a batch id that looks like a formula is made safe for a spreadsheet", () => {
    expect(draftCell(batchesCsvRows([b({ batchId: "=1+1" })])[1][0]).startsWith("\"'=")).toBe(true);
  });
});
