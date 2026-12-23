/** Words of the Runs screen, shared by the page and its "Export CSV" (B144) so the file says what the screen says. */

export const RUN_TRIGGER_LABEL: Record<string, string> = { manual: "Manual", schedule: "Daily schedule", rule_change: "Rule change" };

/** "No change", "Failed · <code>" or "Changed", as the Status chip shows it. */
export function runStatusLabel(status: string, code: string | null): string {
  if (status === "no_change") return "No change";
  if (status === "failed") return code ? `Failed · ${code}` : "Failed";
  return "Changed";
}

export interface RunCsvInput {
  id: string; entityId: string; trigger: string; status: string; ruleSetVersion: string; policyRevision: number;
  startedAt: string; finishedAt: string; inputSha256: string | null; errorCode: string | null;
  counts: { matched: number; withDifference: number; review: number; exceptions: number; unpaid: number; kept: number; notices: number };
}

export const RUNS_CSV_HEADER = [
  "started_utc", "finished_utc", "entity", "trigger", "status", "rule_set_version", "policy_revision",
  "matched", "with_difference", "review", "exceptions", "unpaid", "closed_kept", "rule_change_notices", "input_sha256", "run_id",
] as const;

/**
 * Runs "Export CSV" (B144): the runs in the order given (newest first, as the screen lists them), the screen's words
 * for trigger and status, the counts, and the run's input hash and id so a reviewer can tie a run to the audit log.
 * Never a file's contents. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function runsCsvRows(runs: readonly RunCsvInput[]): string[][] {
  return [[...RUNS_CSV_HEADER], ...runs.map((r) => [
    r.startedAt, r.finishedAt, r.entityId, RUN_TRIGGER_LABEL[r.trigger] ?? r.trigger, runStatusLabel(r.status, r.errorCode), r.ruleSetVersion, String(r.policyRevision),
    String(r.counts.matched), String(r.counts.withDifference), String(r.counts.review), String(r.counts.exceptions), String(r.counts.unpaid), String(r.counts.kept), String(r.counts.notices),
    r.inputSha256 ?? "", r.id,
  ])];
}
