import { describe, expect, it } from "vitest";
import { API_LOG_CSV_HEADER, apiLogCsvRows } from "../src/lib/clearline/api-keys";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B141: Developers > Logs "Export CSV". Fictional keys only. */
const row = { at: "2026-12-23T05:41:07.123Z", keyName: "Ledger sync", key: "cl_t…9f3c", method: "GET", path: "/v1/transfers", status: 200, durationMs: 41 };

describe("API request log CSV", () => {
  it("has the screen's columns, the full UTC time and the result in words", () => {
    const [head, ...body] = apiLogCsvRows([row, { ...row, status: 403, path: "/v1/matches", durationMs: 3 }, { ...row, status: 503 }]);
    expect(head).toEqual([...API_LOG_CSV_HEADER]);
    expect(body).toEqual([
      ["2026-12-23T05:41:07.123Z", "Ledger sync", "cl_t…9f3c", "GET", "/v1/transfers", "200", "OK", "41"],
      ["2026-12-23T05:41:07.123Z", "Ledger sync", "cl_t…9f3c", "GET", "/v1/matches", "403", "Scope missing", "3"],
      ["2026-12-23T05:41:07.123Z", "Ledger sync", "cl_t…9f3c", "GET", "/v1/transfers", "503", "Server error", "41"],
    ]);
  });

  it("an empty log is the header alone", () => {
    expect(apiLogCsvRows([])).toEqual([[...API_LOG_CSV_HEADER]]);
  });

  it("a key name a person typed cannot become a spreadsheet formula", () => {
    const [, cells] = apiLogCsvRows([{ ...row, keyName: '=HYPERLINK("http://example.invalid","x")' }]);
    const line = cells.map(draftCell).join(",");
    expect(line).toContain(`"'=HYPERLINK(""http://example.invalid"",""x"")"`);
    expect(line.split(",")[0]).toBe("2026-12-23T05:41:07.123Z");
  });
});
