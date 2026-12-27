import { describe, expect, it } from "vitest";
import { RULE_NOTICES_CSV_HEADER, ruleNoticesCsvRows } from "../src/lib/clearline/merchant/rule-notices-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B258: Runs > "Rule change would differ" "Export CSV". Fictional payments only. */
describe("rule-change notices CSV", () => {
  const n = { entityId: "ENT-1", orderId: "ORD-2", runId: "run-1", storedDecision: "matched_with_difference", storedRuleId: "M3.x", newDecision: "suggested_for_review", newRuleId: "M4.y", ruleSetVersion: "rules#2", policyRevision: 3, at: "2026-11-02T01:02:03.000Z" };
  it("one row per notice in the order given, both decisions with their rules, rule set, policy revision and run", () => {
    const [head, ...rows] = ruleNoticesCsvRows([n, { ...n, orderId: "ORD-1" }]);
    expect(head).toEqual([...RULE_NOTICES_CSV_HEADER]);
    expect(rows[0]).toEqual(["2026-11-02T01:02:03.000Z", "ENT-1", "ORD-2", "matched_with_difference", "M3.x", "suggested_for_review", "M4.y", "rules#2", "3", "run-1"]);
    expect(rows.map((r) => r[2])).toEqual(["ORD-2", "ORD-1"]);
  });
  it("no notice is the header alone; a payment id that looks like a formula is made safe", () => {
    expect(ruleNoticesCsvRows([])).toEqual([[...RULE_NOTICES_CSV_HEADER]]);
    expect(draftCell(ruleNoticesCsvRows([{ ...n, orderId: "=1+1" }])[1][2]).startsWith("\"'=")).toBe(true);
  });
});
