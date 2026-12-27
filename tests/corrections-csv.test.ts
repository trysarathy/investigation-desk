import { describe, expect, it } from "vitest";
import { CORRECTIONS_CSV_HEADER, correctionsCsvRows } from "../src/lib/clearline/merchant/corrections-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B257: Close > corrections of locked months "Export CSV". Fictional payments only. */
describe("corrections of locked months CSV", () => {
  const c = { orderId: "ORD-2", correctsPeriod: "2026-10", correctionPeriod: "2026-11", runId: "run-1", storedDecision: "matched_with_difference", storedRuleId: "M3.x", newDecision: "suggested_for_review", newRuleId: "M4.y", at: "2026-11-02T01:02:03.000Z" };
  it("one row per correction in the order given, both decisions with their rules, the run and when", () => {
    const [head, ...rows] = correctionsCsvRows("ENT-1", [c, { ...c, orderId: "ORD-1", storedDecision: null, storedRuleId: null }]);
    expect(head).toEqual([...CORRECTIONS_CSV_HEADER]);
    expect(rows[0]).toEqual(["ENT-1", "ORD-2", "2026-10", "2026-11", "matched_with_difference", "M3.x", "suggested_for_review", "M4.y", "run-1", "2026-11-02T01:02:03.000Z"]);
    // no decision before: "none", as the screen says
    expect(rows[1].slice(1, 6)).toEqual(["ORD-1", "2026-10", "2026-11", "none", ""]);
  });
  it("no correction is the header alone; a payment id that looks like a formula is made safe", () => {
    expect(correctionsCsvRows("ENT-1", [])).toEqual([[...CORRECTIONS_CSV_HEADER]]);
    expect(draftCell(correctionsCsvRows("E", [{ ...c, orderId: "=1+1" }])[1][1]).startsWith("\"'=")).toBe(true);
  });
});
