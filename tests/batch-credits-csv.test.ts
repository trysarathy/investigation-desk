import { describe, expect, it } from "vitest";
import { BATCH_CREDITS_CSV_HEADER, batchCreditsCsvRows, type BatchCreditCsvLine } from "../src/lib/clearline/merchant/batch-credits-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B262: Batch page "Bank credits considered" "Export CSV". Fictional bank lines only. */
const credit = (o: Partial<BatchCreditCsvLine>): BatchCreditCsvLine => ({ bankLineId: "BL-1", valueDate: "2026-11-25", amountMinor: "4012345", namesBatch: "reference", amountEqualsNet: true, chosen: true, why: "Names the batch and equals the net.", ...o });

describe("batch bank credits CSV", () => {
  it("lists the credits in order with the screen's words and exact decimals", () => {
    const [head, ...rows] = batchCreditsCsvRows("B-1", "SGD", [credit({}), credit({ bankLineId: "BL-2", namesBatch: "no", amountEqualsNet: true, chosen: false, why: "Same amount but does not name the batch." }), credit({ bankLineId: "BL-3", namesBatch: "description", amountMinor: "100", amountEqualsNet: false, chosen: false })]);
    expect(head).toEqual([...BATCH_CREDITS_CSV_HEADER]);
    expect(rows[0]).toEqual(["B-1", "BL-1", "2026-11-25", "40123.45", "SGD", "By reference", "Yes", "Chosen", "Names the batch and equals the net."]);
    expect(rows[1].slice(1, 8)).toEqual(["BL-2", "2026-11-25", "40123.45", "SGD", "No", "Yes", ""]);
    expect(rows[2].slice(3, 7)).toEqual(["1.00", "SGD", "In the description", "No"]);
  });
  it("keeps amounts beyond 2^53 exact, keeps a negative sign; no credits is the header alone", () => {
    expect(batchCreditsCsvRows("B-1", "USD", [credit({ amountMinor: "90071992547409930001" })])[1][3]).toBe("900719925474099300.01");
    expect(batchCreditsCsvRows("B-1", "AED", [credit({ amountMinor: "-5" })])[1][3]).toBe("-0.05");
    expect(batchCreditsCsvRows("B-1", "SGD", [])).toEqual([[...BATCH_CREDITS_CSV_HEADER]]);
  });
  it("a reason or bank line id that looks like a formula is made safe for a spreadsheet", () => {
    const r = batchCreditsCsvRows("B-1", "SGD", [credit({ bankLineId: "+SUM(1)", why: "=cmd()" })])[1];
    expect(draftCell(r[1]).startsWith("\"'+")).toBe(true);
    expect(draftCell(r[8]).startsWith("\"'=")).toBe(true);
  });
});
