import { describe, expect, it } from "vitest";
import { DAILY_REPORT_CSV_HEADER, dailyReportCsvRows } from "../src/lib/clearline/merchant/daily-report-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const row = { entityId: "ENT-SG-01", entity: "Straits SG", timezone: "Asia/Singapore", payments: 12, settlements: 4, settlementsTied: 3, settlementsSettled: 2, exceptions: 1, writeoffsAwaitingApproval: 0 };

describe("Daily report CSV rows (B164)", () => {
  it("keeps the page's order, splits 'tied of settlements', and keeps the merchant day as given", () => {
    const rows = dailyReportCsvRows("2026-11-03", [row, { ...row, entityId: "ENT-US-02", entity: "Straits US", timezone: "America/New_York", payments: 0, settlementsTied: 0 }]);
    expect(rows[0]).toEqual([...DAILY_REPORT_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["2026-11-03", "ENT-SG-01", "Straits SG", "Asia/Singapore", "12", "4", "3", "2", "1", "0"],
      ["2026-11-03", "ENT-US-02", "Straits US", "America/New_York", "0", "4", "0", "2", "1", "0"],
    ]);
  });
  it("no entity with data that day is the header only", () => {
    expect(dailyReportCsvRows("2026-11-03", [])).toEqual([[...DAILY_REPORT_CSV_HEADER]]);
  });
  it("an entity name that starts like a formula is made safe by the caller", () => {
    const [, r] = dailyReportCsvRows("2026-11-03", [{ ...row, entity: "=HYPERLINK(\"x\")" }]);
    expect(r.map(draftCell).join(",")).not.toMatch(/,=HYPERLINK/);
  });
});
