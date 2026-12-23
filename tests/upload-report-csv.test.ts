import { describe, expect, it } from "vitest";
import { DUPLICATE_WORDS, UPLOAD_REPORT_CSV_HEADER, uploadReportCsvRows } from "../src/lib/clearline/merchant/upload-report-csv";
import { reasonText } from "../src/lib/clearline/upload-words";
import { fieldOf } from "../src/lib/clearline/mapping";

/** B153: an upload's validation report as CSV. Fictional rows only; reason codes, never cell values. */
describe("upload validation report CSV", () => {
  it("keeps the order given, the screen's status words and each reason as the screen writes it", () => {
    const [head, ...rows] = uploadReportCsvRows("provider_export", [
      { rowNumber: 1, status: "accepted", reasonCodes: [] },
      { rowNumber: 2, status: "rejected", reasonCodes: [{ field: "quote_rate", code: "amount_not_a_number", level: "error" }, { code: "row_too_short", level: "error" }] },
      { rowNumber: 3, status: "warning", reasonCodes: [{ field: "created_at", code: "date_no_offset", level: "warning" }] },
      { rowNumber: 4, status: "duplicate", reasonCodes: null },
    ]);
    expect(head).toEqual([...UPLOAD_REPORT_CSV_HEADER]);
    expect(rows.map((r) => r[0])).toEqual(["1", "2", "3", "4"]);
    expect(rows.map((r) => r[1])).toEqual(["Accepted", "Rejected", "Accepted with a warning", "Duplicate (already imported)"]);
    expect(rows[0][2]).toBe("");
    const rate = fieldOf("provider_export", "quote_rate")?.label ?? "quote rate";
    expect(rows[1][2]).toBe(`Error: ${rate} ${reasonText("amount_not_a_number")}. Error: ${reasonText("row_too_short")}.`);
    expect(rows[2][2]).toMatch(/^Warning: /);
    expect(rows[3][2]).toBe(DUPLICATE_WORDS);
  });
  it("an unknown status or field keeps its code readable; no rows is the header alone", () => {
    const [, r] = uploadReportCsvRows("provider_export", [{ rowNumber: 9, status: "something_new", reasonCodes: [{ field: "not_a_field", code: "x", level: "error" }] }]);
    expect(r[1]).toBe("something_new");
    expect(r[2]).toContain("not a field");
    expect(uploadReportCsvRows("bank_statement", [])).toEqual([[...UPLOAD_REPORT_CSV_HEADER]]);
  });
});
