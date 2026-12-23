import { describe, expect, it } from "vitest";
import { UPLOADS_CSV_HEADER, uploadsCsvRows, type UploadCsvInput } from "../src/lib/clearline/merchant/uploads-view";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B147: Uploads "Export CSV". Fictional uploads only. */
const up = (o: Partial<UploadCsvInput>): UploadCsvInput => ({
  id: "up-1", entityId: "ENT-1", fileType: "provider_export", originalName: "export-nov.csv", status: "validated",
  counts: { rows: 25, accepted: 22, warning: 1, rejected: 2, duplicate: 0 }, uploadedByName: "Fictional Finance", confirmedByName: null,
  createdAt: "2026-12-21T02:00:00.000Z", deleteAfter: "2027-03-21T02:00:00.000Z", contentSha256: "a".repeat(64), ...o,
});

describe("uploads CSV", () => {
  it("lists the uploads in the order given, in the screen's words, with counts, delete-after day, hash and id", () => {
    const [head, ...rows] = uploadsCsvRows([
      up({ id: "up-2", fileType: "bank_statement", status: "confirmed", confirmedByName: "Fictional Approver", createdAt: "2026-12-22T02:00:00.000Z" }),
      up({}),
    ]);
    expect(head).toEqual([...UPLOADS_CSV_HEADER]);
    expect(rows[0][0]).toBe("2026-12-22T02:00:00.000Z");
    expect(rows[0].at(-1)).toBe("up-2");
    expect(rows[0][11]).toBe("Fictional Approver");
    expect(rows[1]).toEqual(["2026-12-21T02:00:00.000Z", "export-nov.csv", "Provider export", "ENT-1", rows[1][4], "25", "22", "1", "2", "0", "Fictional Finance", "", "2027-03-21", "a".repeat(64), "up-1"]);
    expect(rows[1][4]).not.toBe("");
  });
  it("an unknown type keeps its code; no uploads is the header alone", () => {
    expect(uploadsCsvRows([up({ fileType: "something_new" })])[1][2]).toBe("something_new");
    expect(uploadsCsvRows([])).toEqual([[...UPLOADS_CSV_HEADER]]);
  });
  it("a file name that looks like a formula is made safe for a spreadsheet", () => {
    const name = uploadsCsvRows([up({ originalName: "=HYPERLINK(\"x\").csv" })])[1][1];
    expect(draftCell(name).startsWith("\"'=")).toBe(true);
  });
});
