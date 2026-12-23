import { describe, expect, it } from "vitest";
import { RUNS_CSV_HEADER, runStatusLabel, runsCsvRows, type RunCsvInput } from "../src/lib/clearline/merchant/runs-view";

/** B144: Runs "Export CSV". Fictional runs only. */
const run = (o: Partial<RunCsvInput>): RunCsvInput => ({
  id: "run-1", entityId: "ENT-1", trigger: "manual", status: "changed", ruleSetVersion: "rc6-merchant-engine/1#abcdef012345", policyRevision: 2,
  startedAt: "2026-12-21T02:00:00.000Z", finishedAt: "2026-12-21T02:00:03.000Z", inputSha256: "a".repeat(64), errorCode: null,
  counts: { matched: 40, withDifference: 3, review: 2, exceptions: 5, unpaid: 7, kept: 1, notices: 0 }, ...o,
});

describe("runs CSV", () => {
  it("lists the runs in the order given, in the screen's words, with counts, input hash and id", () => {
    const [head, ...rows] = runsCsvRows([
      run({ id: "run-2", trigger: "schedule", status: "failed", errorCode: "input_missing", inputSha256: null, startedAt: "2026-12-22T02:00:00.000Z", finishedAt: "2026-12-22T02:00:01.000Z" }),
      run({}),
      run({ id: "run-0", trigger: "rule_change", status: "no_change" }),
    ]);
    expect(head).toEqual([...RUNS_CSV_HEADER]);
    expect(rows).toEqual([
      ["2026-12-22T02:00:00.000Z", "2026-12-22T02:00:01.000Z", "ENT-1", "Daily schedule", "Failed · input_missing", "rc6-merchant-engine/1#abcdef012345", "2", "40", "3", "2", "5", "7", "1", "0", "", "run-2"],
      ["2026-12-21T02:00:00.000Z", "2026-12-21T02:00:03.000Z", "ENT-1", "Manual", "Changed", "rc6-merchant-engine/1#abcdef012345", "2", "40", "3", "2", "5", "7", "1", "0", "a".repeat(64), "run-1"],
      ["2026-12-21T02:00:00.000Z", "2026-12-21T02:00:03.000Z", "ENT-1", "Rule change", "No change", "rc6-merchant-engine/1#abcdef012345", "2", "40", "3", "2", "5", "7", "1", "0", "a".repeat(64), "run-0"],
    ]);
  });
  it("an unknown trigger keeps its code; a failed run without a code says Failed", () => {
    expect(runsCsvRows([run({ trigger: "worker" })])[1][3]).toBe("worker");
    expect(runStatusLabel("failed", null)).toBe("Failed");
  });
  it("no runs is the header alone", () => {
    expect(runsCsvRows([])).toEqual([[...RUNS_CSV_HEADER]]);
  });
});
