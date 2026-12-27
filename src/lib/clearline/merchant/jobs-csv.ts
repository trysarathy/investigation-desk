/**
 * Runs > Job queue: the screen's words for a job (shared by the live table and its "Export CSV", B253), so the file
 * says exactly what the table says.
 */
export const JOB_KIND: Record<string, string> = { reconcile: "Reconciliation", revaluation: "Revaluation proposals", pickup: "File pickup", retention: "Retention" };
export const JOB_TRIGGER: Record<string, string> = { manual: "Asked by a member", schedule: "Daily schedule", rule_change: "Rule change" };
export const JOB_STAGE: Record<string, string> = {
  chain_verify: "Verifying chain transfers", load: "Reading the stored rows", engine: "Matching", write: "Writing the results", done: "Done",
  revaluation: "Proposing revaluations", pickup: "Picking up files", retention: "Removing expired uploads",
};
export const JOB_STATUS: Record<string, string> = { queued: "Queued", running: "Running", done: "Done", dead: "Failed (dead-letter)", cancelled: "Cancelled" };

/** The newest jobs the file holds; the live table follows the newest 20. */
export const JOBS_CSV_MAX = 100;

/** One job as the queue reads it (listJobs). */
export interface JobCsvInput {
  id: string; kind: string; trigger: string; entityId: string | null; status: string; stage: string | null;
  attempts: number; maxAttempts: number; recoveries: number; lastErrorCode: string | null; runId: string | null;
  createdAt: string; finishedAt: string | null;
  events: readonly { event: string; stage: string | null }[];
}

export const JOBS_CSV_HEADER = ["queued_at", "job", "entity", "trigger", "status", "error_code", "stage", "attempts", "max_attempts", "taken_back", "run_id", "finished_at", "steps", "job_id"] as const;

const stageLabel = (j: JobCsvInput) => (j.stage ? JOB_STAGE[j.stage] ?? j.stage : j.status === "queued" ? "Waiting for the worker" : "");

/** The steps column, as the table writes it: every event but heartbeats, stages in words, joined by arrows. */
export const jobSteps = (events: JobCsvInput["events"]) =>
  events.filter((e) => e.event !== "heartbeat").map((e) => (e.event === "stage" ? JOB_STAGE[e.stage ?? ""] ?? e.stage ?? "" : e.event)).join(" → ");

/**
 * Runs > Job queue "Export CSV" (B253; brief design rules: every table exports). The queue's rows in its order (newest
 * first), the screen's words. Times are ISO in UTC so a spreadsheet can sort them. The worker heartbeat ("12 s ago")
 * and the progress bar are live readings of this moment and are left out; the stage and steps say the same thing.
 * A job of the whole organisation has no entity and says "(organisation)", as the table does. Cells are made safe for
 * a spreadsheet by the caller (draftCell).
 */
export function jobsCsvRows(jobs: readonly JobCsvInput[]): string[][] {
  const out: string[][] = [[...JOBS_CSV_HEADER]];
  for (const j of jobs) {
    out.push([
      new Date(j.createdAt).toISOString(), JOB_KIND[j.kind] ?? j.kind, j.entityId ?? "(organisation)", JOB_TRIGGER[j.trigger] ?? j.trigger,
      JOB_STATUS[j.status] ?? j.status, j.lastErrorCode ?? "", stageLabel(j), String(j.attempts), String(j.maxAttempts), String(j.recoveries),
      j.runId ?? "", j.finishedAt ? new Date(j.finishedAt).toISOString() : "", jobSteps(j.events), j.id,
    ]);
  }
  return out;
}
