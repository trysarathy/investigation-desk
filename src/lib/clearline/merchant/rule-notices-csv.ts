/** One row of Runs > "Rule change would differ", as `listRuns` returns it (B258). */
export interface RuleNoticeCsvInput {
  entityId: string; orderId: string; runId: string; storedDecision: string; storedRuleId: string;
  newDecision: string; newRuleId: string; ruleSetVersion: string; policyRevision: number; at: string;
}

export const RULE_NOTICES_CSV_HEADER = ["noticed_utc", "entity", "payment", "decision_kept", "rule_kept", "would_now_be", "rule_now", "rule_set_version", "policy_revision", "run"] as const;

/**
 * Runs "Export CSV" of the rule-change notices (B258; brief "every table supports … CSV export"): one row per notice in
 * the order given (the screen's order, newest first), the decision a person's close keeps and the one the newer rules
 * would make, each with its rule id, the rule set and policy revision, and the run that noticed it. Stored codes, not
 * screen words, so a spreadsheet can filter on them. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function ruleNoticesCsvRows(rows: readonly RuleNoticeCsvInput[]): string[][] {
  return [[...RULE_NOTICES_CSV_HEADER], ...rows.map((n) => [
    n.at, n.entityId, n.orderId, n.storedDecision, n.storedRuleId, n.newDecision, n.newRuleId, n.ruleSetVersion, String(n.policyRevision), n.runId,
  ])];
}
