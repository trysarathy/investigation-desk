import { describe, expect, it } from "vitest";
import { JOBS_CSV_HEADER, jobSteps, jobsCsvRows, type JobCsvInput } from "../src/lib/clearline/merchant/jobs-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const job = (o: Partial<JobCsvInput>): JobCsvInput => ({
  id: "j1", kind: "reconcile", trigger: "schedule", entityId: "ENT-1", status: "done", stage: "done", attempts: 1, maxAttempts: 5, recoveries: 0,
  lastErrorCode: null, runId: "run-1", createdAt: "2026-12-27T08:00:00+08:00", finishedAt: "2026-12-27T00:01:00Z", events: [], ...o,
});

describe("Runs > Job queue CSV rows (B253)", () => {
  it("the table's words; times as ISO in UTC; steps without heartbeats", () => {
    const rows = jobsCsvRows([job({ events: [{ event: "claimed", stage: null }, { event: "stage", stage: "engine" }, { event: "heartbeat", stage: null }, { event: "stage", stage: "done" }] })]);
    expect(rows[0]).toEqual([...JOBS_CSV_HEADER]);
    expect(rows[1]).toEqual(["2026-12-27T00:00:00.000Z", "Reconciliation", "ENT-1", "Daily schedule", "Done", "", "Done", "1", "5", "0", "run-1", "2026-12-27T00:01:00.000Z", "claimed → Matching → Done", "j1"]);
  });
  it("an organisation job, a queued job, a dead job and unknown keys", () => {
    const [, q, d, u] = jobsCsvRows([
      job({ entityId: null, kind: "retention", status: "queued", stage: null, runId: null, finishedAt: null }),
      job({ status: "dead", lastErrorCode: "ENGINE_FAILED", stage: "engine", recoveries: 2 }),
      job({ kind: "future_kind", trigger: "other", status: "odd", stage: "x" }),
    ]);
    expect(q.slice(1, 7)).toEqual(["Retention", "(organisation)", "Daily schedule", "Queued", "", "Waiting for the worker"]);
    expect(q[10]).toBe(""); expect(q[11]).toBe("");
    expect([d[4], d[5], d[6], d[9]]).toEqual(["Failed (dead-letter)", "ENGINE_FAILED", "Matching", "2"]);
    expect([u[1], u[3], u[4], u[6]]).toEqual(["future_kind", "other", "odd", "x"]);
  });
  it("none is the header only; a formula-like value is made safe by the caller", () => {
    expect(jobsCsvRows([])).toEqual([[...JOBS_CSV_HEADER]]);
    expect(jobSteps([{ event: "heartbeat", stage: null }])).toBe("");
    const [, r] = jobsCsvRows([job({ lastErrorCode: "=cmd()" })]);
    expect(r.map(draftCell).join(",")).not.toContain(",=cmd");
  });
});
