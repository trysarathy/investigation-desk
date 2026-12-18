/** v3 Step 10 (§10 screen 10): pilot metrics from the organisation's own records; the hours saved is always an estimate. */
import { describe, expect, it } from "vitest";
import { MIN_HANDLED_FOR_ESTIMATE, pilotEstimates } from "../src/lib/clearline/merchant/pilot-estimates";

const base = { firstUploadAt: "2026-12-01T09:00:00Z", firstResultAt: "2026-12-01T09:07:30Z", minutesLogged: 60, handledByPerson: 20, matchedAutomatically: 400 };

describe("pilotEstimates", () => {
  it("time to first result: first upload → first finished run", () => {
    expect(pilotEstimates(base).timeToFirstResult).toEqual({ minutes: 7.5, text: "8 min from the first file uploaded to the first finished run." });
    expect(pilotEstimates({ ...base, firstResultAt: "2026-12-02T15:00:00Z" }).timeToFirstResult.text).toBe("30.0 h from the first file uploaded to the first finished run.");
    expect(pilotEstimates({ ...base, firstUploadAt: null, firstResultAt: null }).timeToFirstResult).toEqual({ minutes: null, text: "No file uploaded yet." });
    expect(pilotEstimates({ ...base, firstResultAt: null }).timeToFirstResult.minutes).toBeNull();
  });

  it("hours saved: own minutes per handled payment × automatic matches, labelled an estimate with its inputs", () => {
    const h = pilotEstimates(base).hoursSaved;
    expect(h).toEqual({ hours: 20, label: "Estimate", text: "Estimate, not measured: 60 min logged over 20 payments handled by a person (3.0 min each), times 400 payments matched automatically." });
  });

  it("no number without the inputs: no minutes logged, or too few payments handled by a person", () => {
    expect(pilotEstimates({ ...base, minutesLogged: 0 }).hoursSaved).toMatchObject({ hours: null, label: "Estimate" });
    const few = pilotEstimates({ ...base, handledByPerson: MIN_HANDLED_FOR_ESTIMATE - 1 }).hoursSaved;
    expect(few.hours).toBeNull();
    expect(few.text).toBe(`Not estimated: 4 payments handled by a person so far; the estimate needs at least ${MIN_HANDLED_FOR_ESTIMATE}.`);
  });
});
