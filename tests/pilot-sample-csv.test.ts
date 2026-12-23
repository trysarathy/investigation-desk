import { describe, expect, it } from "vitest";
import { PILOT_SAMPLE_CSV_HEADER, pilotSampleCsvRows } from "../src/lib/clearline/merchant/pilot-sample-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B154: Pilot metrics > Reviewed sample "Export CSV". Fictional payments and reviewers only. */
describe("pilot reviewed sample CSV", () => {
  it("one row per sampled match in the order given, the screen's words, counts and each review", () => {
    const [head, ...rows] = pilotSampleCsvRows([
      { orderId: "ORD-9", decision: "matched_with_difference", ruleId: "R-TOL", reviews: [{ verdict: "correct", name: "Ana Fictional" }, { verdict: "wrong", name: "Ben Fictional" }] },
      { orderId: "ORD-1", decision: "matched", ruleId: null, reviews: [] },
    ]);
    expect(head).toEqual([...PILOT_SAMPLE_CSV_HEADER]);
    expect(rows[0]).toEqual(["ORD-9", "Matched with difference", "R-TOL", "yes", "1", "1", "correct Ana Fictional · wrong Ben Fictional"]);
    expect(rows[1]).toEqual(["ORD-1", "Matched", "", "no", "0", "0", ""]);
  });
  it("nothing sampled is the header alone; an unknown decision keeps its code", () => {
    expect(pilotSampleCsvRows([])).toEqual([[...PILOT_SAMPLE_CSV_HEADER]]);
    expect(pilotSampleCsvRows([{ orderId: "O", decision: "other", ruleId: null, reviews: [] }])[1][1]).toBe("other");
  });
  it("a payment id or name that looks like a formula is made safe for a spreadsheet", () => {
    const [, r] = pilotSampleCsvRows([{ orderId: "=1+1", decision: "matched", ruleId: null, reviews: [{ verdict: "correct", name: "@x" }] }]);
    expect(draftCell(r[0]).startsWith("\"'=")).toBe(true);
  });
});
