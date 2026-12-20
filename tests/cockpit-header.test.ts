import { describe, expect, it } from "vitest";
import { cockpitHeader, monthName, typeBars } from "@/lib/clearline/merchant/cockpit-header";

const g = (type: string, count: number, valueMinor: string, valueUnknown = 0) => ({ type, label: type, count, valueMinor, valueUnknown, owners: [], ids: [], orderIds: [] });
const c = (matchedBySystem: number, approvedByPerson: number, open: number, missingData: number) => ({ matchedBySystem, approvedByPerson, open, missingData });

describe("Close cockpit header (v3 §10, D3)", () => {
  it("names the month", () => {
    expect(monthName("2026-11")).toBe("November 2026");
    expect(monthName("2027-01")).toBe("January 2027");
    expect(monthName("bad")).toBe("bad");
  });
  it("answers with the number of blockers (open + missing data)", () => {
    expect(cockpitHeader("2026-11", { completeness: c(1, 0, 3, 1), exceptionsByType: [] }).answer).toBe("Can this period be closed? 4 blockers remain.");
    expect(cockpitHeader("2026-11", { completeness: c(1, 0, 1, 0), exceptionsByType: [] }).answer).toBe("Can this period be closed? 1 blocker remains.");
    expect(cockpitHeader("2026-11", { completeness: c(4, 1, 0, 0), exceptionsByType: [] }).answer).toBe("Can this period be closed? Yes: every payment is matched.");
    expect(cockpitHeader("2026-11", { completeness: c(0, 0, 0, 0), exceptionsByType: [] }).answer).toMatch(/no payments are loaded/);
  });
  it("sums open exceptions and their known value; unknown values are counted apart, never as 0", () => {
    const h = cockpitHeader("2026-11", { completeness: c(1, 0, 2, 0), exceptionsByType: [g("a", 2, "14580"), g("b", 1, "32400", 1)] });
    expect([h.openExceptions, h.openValueMinor, h.openValueUnknown]).toEqual([3, "46980", 1]);
  });
  it("bars are shares of the largest value", () => {
    expect(typeBars([g("a", 1, "100"), g("b", 1, "50"), g("c", 1, "0")])).toEqual({ a: 1, b: 0.5, c: 0 });
    expect(typeBars([g("a", 1, "0")])).toEqual({ a: 0 });
  });
});
