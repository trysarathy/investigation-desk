import { describe, expect, it } from "vitest";
import { AUDITOR_ACCESS_CSV_HEADER, auditorAccessCsvRows, auditorAccessRows, auditorGrantState, grantCoversMonth, type AuditorGrantRecord } from "@/lib/clearline/merchant/auditor-access";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";

const now = new Date("2026-12-18T00:00:00Z");
const base: AuditorGrantRecord = { grantId: "g1", name: "Ada Auditor", email: "ada@audit.example", periodStart: "2026-11-01", periodEnd: "2026-11-30",
  expiresAt: "2026-12-21T09:00:00Z", revokedAt: null, createdAt: "2026-12-01T00:00:00Z" };

describe("auditor access on the Evidence page", () => {
  it("an active grant says the month and when it ends", () => {
    const [r] = auditorAccessRows([base], now);
    expect(r).toEqual({ grantId: "g1", who: "Ada Auditor <ada@audit.example>", months: "2026-11", state: "active", status: "Ends in 3 days (2026-12-21 09:00 UTC)" });
  });

  it("less than a day left is said in hours, never 0 days", () => {
    const [r] = auditorAccessRows([{ ...base, expiresAt: "2026-12-18T00:30:00Z" }], now);
    expect(r.status).toBe("Ends in 1 hour (2026-12-18 00:30 UTC)");
  });

  it("expired and revoked grants are labelled, revoked wins over expired", () => {
    expect(auditorGrantState({ expiresAt: "2026-12-18T00:00:00Z", revokedAt: null }, now)).toBe("expired");
    expect(auditorGrantState({ expiresAt: "2026-12-01T00:00:00Z", revokedAt: "2026-11-20T10:00:00Z" }, now)).toBe("revoked");
    const rows = auditorAccessRows([
      { ...base, grantId: "old", expiresAt: "2026-12-01T00:00:00Z" },
      { ...base, grantId: "rev", revokedAt: "2026-12-02T10:00:00Z" },
      { ...base, grantId: "live", periodStart: "2026-10-01" },
    ], now);
    expect(rows.map((r) => [r.grantId, r.state, r.status])).toEqual([
      ["live", "active", "Ends in 3 days (2026-12-21 09:00 UTC)"],
      ["old", "expired", "Ended 2026-12-01 00:00 UTC"],
      ["rev", "revoked", "Revoked 2026-12-02 10:00 UTC"],
    ]);
    expect(rows[0].months).toBe("2026-10 to 2026-11");
  });

  it("a person with no separate name is shown by email only", () => {
    expect(auditorAccessRows([{ ...base, name: "ada@audit.example" }], now)[0].who).toBe("ada@audit.example");
  });

  it("covers only whole months inside the grant", () => {
    const g = { periodStart: "2026-10-01", periodEnd: "2026-11-30" };
    expect(["2026-09", "2026-10", "2026-11", "2026-12", "2026-1", "x"].map((m) => grantCoversMonth(g, m))).toEqual([false, true, true, false, false, false]);
  });
});

describe("B255: Evidence > Auditor access Export CSV", () => {
  it("one row per grant in the page's order, with the page's words and exact ISO times", () => {
    const [head, ...rows] = auditorAccessCsvRows([
      { ...base, grantId: "rev", revokedAt: "2026-12-02T10:00:00Z" },
      { ...base, grantId: "old", expiresAt: "2026-12-01T00:00:00Z" },
      { ...base, grantId: "live", periodStart: "2026-10-01" },
    ], now);
    expect(head).toEqual([...AUDITOR_ACCESS_CSV_HEADER]);
    expect(rows.map((r) => r.at(-1))).toEqual(["live", "old", "rev"]);
    expect(rows[0]).toEqual(["Ada Auditor", "ada@audit.example", "2026-10", "2026-11", "Active", "Ends in 3 days (2026-12-21 09:00 UTC)", "2026-12-21T09:00:00Z", "", "2026-12-01T00:00:00Z", "live"]);
    expect(rows[1].slice(4, 8)).toEqual(["Ended", "Ended 2026-12-01 00:00 UTC", "2026-12-01T00:00:00Z", ""]);
    expect(rows[2].slice(4, 8)).toEqual(["Revoked", "Revoked 2026-12-02 10:00 UTC", "2026-12-21T09:00:00Z", "2026-12-02T10:00:00Z"]);
  });
  it("no grants is the header only; a name equal to the email leaves the name empty", () => {
    expect(auditorAccessCsvRows([], now)).toEqual([[...AUDITOR_ACCESS_CSV_HEADER]]);
    expect(auditorAccessCsvRows([{ ...base, name: "ada@audit.example" }], now)[1].slice(0, 2)).toEqual(["", "ada@audit.example"]);
  });
  it("a name that starts like a formula is made safe by the cell writer the export uses", () => {
    expect(draftCell(auditorAccessCsvRows([{ ...base, name: "=HYPERLINK(1)" }], now)[1][0]).startsWith("=")).toBe(false);
  });
});
