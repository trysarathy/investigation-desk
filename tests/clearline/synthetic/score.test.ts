import { describe, expect, it } from "vitest";
import { merchant } from "@/lib/clearline";
import { TARGET_POLICY, computeTruth, pairKey, scoreRun, smallWorld, toReconcileInput, type ScoredRecord, type SyntheticTruth } from "@/lib/clearline/synthetic";

const tref = (h: string) => ({ network: "ethereum", txHash: h, logIndex: 0 });
const truth = (orders: { orderId: string; decision: string }[], pairs: string[]): SyntheticTruth =>
  ({ orders, correctPairs: new Set(pairs) }) as unknown as SyntheticTruth;
const rec = (orderId: string, decision: string, hashes: string[] = []): ScoredRecord =>
  ({ orderId, explanation: { decision }, chain: { transfers: hashes.map(tref), pending: [] } }) as unknown as ScoredRecord;

describe("scoreRun", () => {
  it("counts a transfer on the wrong order as a false attachment", () => {
    const t = truth([{ orderId: "A", decision: "matched" }, { orderId: "B", decision: "matched" }], [pairKey("ethereum|0x1|0", "A")]);
    const s = scoreRun(t, [rec("A", "matched"), rec("B", "matched", ["0x1"])]);
    expect(s.falseAttachments).toBe(1);
  });

  it("counts closing an order the truth keeps open as a false auto-close, including any_non_closing", () => {
    const t = truth([{ orderId: "A", decision: "suggested_for_review" }, { orderId: "B", decision: "any_non_closing" }, { orderId: "C", decision: "exception" }], []);
    const s = scoreRun(t, [rec("A", "matched"), rec("B", "matched_with_difference"), rec("C", "suggested_for_review")]);
    expect(s.falseAutoCloses).toBe(2);
    expect(s.closableByTruth).toBe(0);
    expect(Number.isNaN(s.autoMatchRate)).toBe(true);
    expect(s.disagreements.map((d) => d.orderId)).toEqual(["A", "B", "C"]);
  });

  it("auto-match rate is over orders the truth says are closable; not_evaluated is left out", () => {
    const t = truth([{ orderId: "A", decision: "matched" }, { orderId: "B", decision: "matched_with_difference" }, { orderId: "C", decision: "not_evaluated" }], []);
    const s = scoreRun(t, [rec("A", "matched"), rec("B", "suggested_for_review"), rec("C", "matched")]);
    expect(s.autoMatchRate).toBe(0.5);
    expect(s.evaluated).toBe(2);
    expect(s.autoMatched).toBe(2);
    expect(s.falseAutoCloses).toBe(0);
  });
});

describe("timed-run scoring on the small synthetic preset", () => {
  it("zero false attachments and zero false auto-closes", () => {
    const world = smallWorld();
    const t = computeTruth(world, TARGET_POLICY);
    const records = world.entitySpecs.flatMap((e) => merchant.reconcile(toReconcileInput(world, e.id)).records as unknown as ScoredRecord[]);
    const s = scoreRun(t, records);
    expect(s.orders).toBeGreaterThan(0);
    expect(s.falseAttachments).toBe(0);
    expect(s.falseAutoCloses).toBe(0);
  });
});
