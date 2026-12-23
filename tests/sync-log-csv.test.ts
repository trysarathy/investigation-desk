import { describe, expect, it } from "vitest";
import { SYNC_LOG_CSV_HEADER, syncLog, syncLogCsvRows } from "../src/lib/clearline/merchant/integrations-view";

/** B142: Integrations "Export CSV" of the sync log. Fictional files and journals only. */
describe("sync log CSV", () => {
  it("lists the screen's rows in its order, in the screen's words", () => {
    const log = syncLog({
      uploads: [{ id: "u1", at: "2026-12-20T03:00:00.000Z", type: "Provider export", name: "payments-nov.csv", status: "confirmed", statusLabel: "Confirmed", accepted: 40, rejected: 2, entityId: "ENT-1" }],
      postings: [{ id: "p1", updatedAt: "2026-12-21T03:00:00.000Z", connectionId: "c1", proposalId: "JE-0007", status: "failed", error: "Xero answered 503", attempts: 2, entityId: "ENT-1" }],
      drafts: [],
      connections: [{ id: "c1", provider: "xero" }],
    } as Parameters<typeof syncLog>[0]);
    const [head, ...rows] = syncLogCsvRows(log);
    expect(head).toEqual([...SYNC_LOG_CSV_HEADER]);
    expect(rows).toEqual([
      ["2026-12-21T03:00:00.000Z", "Out", "Xero", "JE-0007", "Failed", "Xero answered 503 · 2 tries"],
      ["2026-12-20T03:00:00.000Z", "In", "Provider export", "payments-nov.csv", "Confirmed", "40 rows accepted, 2 rejected"],
    ]);
  });
  it("an empty log is the header alone", () => {
    expect(syncLogCsvRows([])).toEqual([[...SYNC_LOG_CSV_HEADER]]);
  });
});

describe("sync log CSV cells", () => {
  it("a file name a person chose cannot become a spreadsheet formula", async () => {
    const { draftCell } = await import("../src/lib/clearline/exports/journal-drafts");
    expect(draftCell("=SUM(A1).csv")).toBe("\"'=SUM(A1).csv\"");
  });
});
