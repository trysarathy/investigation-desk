import { describe, expect, it } from "vitest";
import { merchant } from "@/lib/clearline";
import {
  BENCH_PRESET_PARAMS, OPT_IN_SCENARIOS, SCENARIOS, TARGET_POLICY, benchWorld, computeTruth, scoreByScenario, scoreRun, smallWorld, toReconcileInput, wilson,
  type ScoredRecord, type SyntheticWorld,
} from "@/lib/clearline/synthetic";

function run(world: SyntheticWorld) {
  const truth = computeTruth(world, TARGET_POLICY);
  const records: ScoredRecord[] = [];
  for (const e of world.entitySpecs) records.push(...(merchant.reconcile(toReconcileInput(world, e.id)).records as unknown as ScoredRecord[]));
  return { truth, records };
}

describe("wilson", () => {
  it("matches the statsmodels proportion_confint(method='wilson') values", () => {
    const a = wilson(57, 57);
    expect(a.low).toBeCloseTo(0.9369, 3);
    expect(a.high).toBeCloseTo(1, 9);
    const b = wilson(43, 59);
    expect(b.low).toBeCloseTo(0.6041, 3);
    expect(b.high).toBeCloseTo(0.826, 2); // MATCHING_EVALS §2 quotes 82.6%
  });
  it("returns null bounds for n = 0", () => {
    expect(wilson(0, 0)).toEqual({ low: null, high: null });
  });
});

describe("scoreByScenario", () => {
  it("splits a run by scenario and the parts add up to the whole", () => {
    const { truth, records } = run(smallWorld());
    const whole = scoreRun(truth, records);
    const parts = scoreByScenario(truth, records);
    const sum = (k: "orders" | "closableByTruth" | "autoMatchedClosable" | "falseAutoCloses" | "decisionAgreement") =>
      Object.values(parts).reduce((s, p) => s + p[k], 0);
    expect(sum("closableByTruth")).toBe(whole.closableByTruth);
    expect(sum("autoMatchedClosable")).toBe(whole.autoMatchedClosable);
    expect(sum("falseAutoCloses")).toBe(whole.falseAutoCloses);
    expect(sum("decisionAgreement")).toBe(whole.decisionAgreement);
    for (const s of Object.keys(parts)) expect((SCENARIOS as readonly string[]).includes(s)).toBe(true);
  });
});

describe("5,000-payment benchmark (master prompt §11; synthetic, fictional)", () => {
  it("uses 5,000 payments and 50 customers", () => {
    const p = BENCH_PRESET_PARAMS();
    expect(p.paymentCount).toBe(5_000);
    expect(p.customerCount).toBe(50);
  });

  it("meets WOW 2 acceptance: 0 false auto-matches, 0 wrong attachments, >= 90% of non-ambiguous orders closed, every scenario present", () => {
    const world = benchWorld();
    expect(world.customers.length).toBe(50);
    const { truth, records } = run(world);
    const s = scoreRun(truth, records);
    expect(s.falseAutoCloses).toBe(0);
    expect(s.falseAttachments).toBe(0);
    expect(s.autoMatchRate).toBeGreaterThanOrEqual(0.9);
    for (const sc of SCENARIOS.filter((x) => !OPT_IN_SCENARIOS.has(x))) expect(truth.orders.filter((o) => o.scenario === sc).length, sc).toBeGreaterThan(0);
  }, 60_000);
});
