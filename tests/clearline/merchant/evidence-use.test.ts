/**
 * v1/ledger-grade part 3: single-use evidence (UTXO-style). Every piece of evidence is consumed once: by one payment
 * (a bank line: by one batch), or split across named consumers in parts that sum exactly. Fictional data (case 1).
 */
import { describe, expect, it } from "vitest";
import { reconcile } from "@/lib/clearline/merchant";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import {
  SINGLE_USE_RULE, planConsumers, planEvidence, splitProblem,
  type EvidenceClaim, type HeldConsumption,
} from "@/lib/clearline/merchant/evidence-use";

const TRANSFER = "tron|fict_tron_tx_24817|0";
const BANK = "BL-SG-1125-01";
const BATCH = "B-1124-001";
const held = (h: Partial<HeldConsumption> & Pick<HeldConsumption, "evidenceKind" | "evidenceKey" | "consumerId">): HeldConsumption => ({
  evidenceAmount: h.evidenceKind === "bank_line" ? 596124n : 999000000n, share: "whole", consumerKind: h.evidenceKind === "bank_line" ? "settlement_batch" : "payment",
  amount: h.amount ?? h.evidenceAmount ?? (h.evidenceKind === "bank_line" ? 596124n : 999000000n), reDecided: false, ...h,
});
const rec = (r: ReturnType<typeof reconcile>, id: string) => r.records.find((x) => x.orderId === id)!;
const decision = (r: ReturnType<typeof reconcile>, id: string) => [rec(r, id).explanation.decision, rec(r, id).explanation.ruleId];
const asHeld = (r: ReturnType<typeof reconcile>): HeldConsumption[] => r.evidence.consume.map((c) => ({
  evidenceKind: c.evidence.kind, evidenceKey: c.evidence.key, evidenceAmount: c.evidence.amount, share: "whole", consumerKind: c.consumer.kind, consumerId: c.consumer.id, amount: c.evidence.amount, reDecided: true,
}));

describe("single consumption", () => {
  it("a closing payment consumes its chain transfer and settlement line once; a tied batch consumes its bank line", () => {
    const r = reconcile(case1());
    expect(decision(r, "BK-24817")).toEqual(["matched_with_difference", "M4.tolerance.within_band"]);
    expect(r.evidence.consume.map((c) => [c.evidence.kind, c.evidence.key, c.consumer.kind, c.consumer.id, c.evidence.amount])).toEqual([
      ["bank_line", BANK, "settlement_batch", BATCH, 596124n],
      ["chain_transfer", TRANSFER, "payment", "BK-24817", 999000000n],
      ["settlement_batch_line", `${BATCH}|payment|PP-24817`, "payment", "BK-24817", 134865n],
    ]);
    expect(r.evidence.refusals).toEqual([]);
  });
  it("payments that do not close (review, exception) consume nothing", () => {
    const r = reconcile(case1());
    expect(r.evidence.consume.filter((c) => c.consumer.kind === "payment").map((c) => c.consumer.id)).toEqual(["BK-24817", "BK-24817"]);
  });
});

describe("reuse is refused", () => {
  it(`[${SINGLE_USE_RULE}] a chain transfer another payment already holds: exception in plain words, never matched, no write-off`, () => {
    const r = reconcile(case1(), { consumed: [held({ evidenceKind: "chain_transfer", evidenceKey: TRANSFER, consumerId: "BK-24823" })] });
    expect(decision(r, "BK-24817")).toEqual(["exception", SINGLE_USE_RULE]);
    const a = rec(r, "BK-24817").attention!;
    expect(a.owner).toBe("Payment Operations");
    expect(a.reason).toBe("This chain transfer (tron fict_tron_tx_24817 log 0) already settles BK-24823. Evidence is used once, so it cannot also settle BK-24817.");
    expect(a.nextStep).toMatch(/^Check which order this evidence really belongs to\. If it pays both, record an exact split/);
    expect(r.exceptions.find((e) => e.id === "EX-BK-24817")).toMatchObject({ ruleId: SINGLE_USE_RULE, orderId: "BK-24817", owner: "Payment Operations", reason: a.reason, nextStep: a.nextStep });
    expect(r.writeOffs).toEqual([]);
    expect(r.evidence.refusals.map((x) => [x.reason, x.consumer.id, x.heldBy.map((h) => h.id)])).toEqual([["already_consumed", "BK-24817", ["BK-24823"]]]);
    // a refused payment consumes nothing at all (its settlement line is not taken either)
    expect(r.evidence.consume.filter((c) => c.consumer.id === "BK-24817")).toEqual([]);
  });
  it(`[${SINGLE_USE_RULE}] a bank line that already settles another batch: the batch is not tied and its payments are exceptions`, () => {
    const r = reconcile(case1(), { consumed: [held({ evidenceKind: "bank_line", evidenceKey: BANK, consumerId: "B-1123-009" })] });
    const b = r.bridges[0];
    expect([b.tied, b.settlementVerified, b.settled, b.checks.bankLineSingleUse]).toEqual([false, false, false, false]);
    expect(b.singleUse?.reason).toBe("This bank line (BL-SG-1125-01) already settles batch B-1123-009. Evidence is used once, so it cannot also settle batch B-1124-001.");
    expect(b.singleUse?.owner).toBe("Treasury");
    expect(decision(r, "BK-24817")).toEqual(["exception", SINGLE_USE_RULE]);
    expect(rec(r, "BK-24817").attention?.reason).toContain("already settles batch B-1123-009");
    expect(r.evidence.consume.map((c) => c.evidence.kind)).toEqual([]);
  });
  it("two payments claiming the same unheld evidence are both refused: Clearline does not choose", () => {
    const ev = { kind: "chain_transfer" as const, key: "tron|0xab|1", amount: 5n, label: "tron 0xab log 1" };
    const claims: EvidenceClaim[] = [{ evidence: ev, consumer: { kind: "payment", id: "BK-2" } }, { evidence: ev, consumer: { kind: "payment", id: "BK-1" } }];
    const p = planConsumers(claims);
    expect(p.consume).toEqual([]);
    expect(p.refusals.map((r) => [r.reason, r.consumer.id])).toEqual([["contested", "BK-1"], ["contested", "BK-2"]]);
    expect(p.refusals[0].attention.reason).toBe("This chain transfer (tron 0xab log 1) is claimed by both BK-1 and BK-2. Evidence is used once and Clearline does not choose between them.");
  });
  it("a payment refused one piece of evidence withdraws its other claims, which another payment may not take either", () => {
    const t = { kind: "chain_transfer" as const, key: "t", amount: 5n, label: "t" };
    const s = { kind: "settlement_payment_line" as const, key: "s", amount: 5n, label: "s" };
    const p = planConsumers([{ evidence: t, consumer: { kind: "payment", id: "A" } }, { evidence: s, consumer: { kind: "payment", id: "A" } }],
      [{ evidenceKind: "chain_transfer", evidenceKey: "t", evidenceAmount: 5n, share: "whole", consumerKind: "payment", consumerId: "Z", amount: 5n, reDecided: false },
        { evidenceKind: "settlement_payment_line", evidenceKey: "s", evidenceAmount: 5n, share: "whole", consumerKind: "payment", consumerId: "A", amount: 5n, reDecided: true }]);
    expect(p.refusals.map((r) => [r.consumer.id, r.evidence.key])).toEqual([["A", "t"]]);
    expect(p.consume).toEqual([]);
    expect(p.release.map((h) => [h.consumerId, h.evidenceKey])).toEqual([["A", "s"]]);
  });
});

describe("splits", () => {
  const parts = (a: bigint, b: bigint): HeldConsumption[] => [
    held({ evidenceKind: "bank_line", evidenceKey: BANK, consumerId: BATCH, share: "part", amount: a }),
    held({ evidenceKind: "bank_line", evidenceKey: BANK, consumerId: "B-1123-009", share: "part", amount: b }),
  ];
  it("an exact split: each named consumer keeps exactly its part (no new consumption, nothing refused)", () => {
    const ev = { kind: "chain_transfer" as const, key: "t", amount: 10n, label: "t" };
    const part = (id: string, amount: bigint): HeldConsumption => ({ evidenceKind: "chain_transfer", evidenceKey: "t", evidenceAmount: 10n, share: "part", consumerKind: "payment", consumerId: id, amount, reDecided: false });
    const p = planConsumers([{ evidence: ev, consumer: { kind: "payment", id: "A" }, amount: 4n }, { evidence: ev, consumer: { kind: "payment", id: "B" }, amount: 6n }], [part("A", 4n), part("B", 6n)]);
    expect([p.consume, p.refusals]).toEqual([[], []]);
    expect(p.kept.map((h) => [h.consumerId, h.amount])).toEqual([["A", 4n], ["B", 6n]]);
  });
  it("a named part is never stretched: a batch whose net needs the whole bank line is refused its smaller part", () => {
    const r = reconcile(case1(), { consumed: parts(500000n, 96124n) });
    expect(r.bridges[0].tied).toBe(false);
    expect(r.bridges[0].singleUse?.reason).toBe("This bank line (BL-SG-1125-01) is split: the part named for batch B-1124-001 is 500000, but it would use 596124. A part is never stretched to cover more.");
    expect(decision(r, "BK-24817")).toEqual(["exception", SINGLE_USE_RULE]);
  });
  it("a split whose parts do not sum exactly is refused", () => {
    const r = reconcile(case1(), { consumed: parts(500000n, 96123n) });
    expect(r.bridges[0].tied).toBe(false);
    expect(r.bridges[0].singleUse?.reason).toBe("This bank line (BL-SG-1125-01) has a recorded split whose parts do not sum exactly to its amount (596124), so no part of it is used.");
    expect(decision(r, "BK-24817")).toEqual(["exception", SINGLE_USE_RULE]);
  });
  it("a consumer that is not a named part is refused", () => {
    const r = reconcile(case1(), { consumed: parts(500000n, 96124n).map((h, i) => (i === 0 ? { ...h, consumerId: "B-1123-010" } : h)) });
    expect(r.bridges[0].singleUse?.reason).toBe("This bank line (BL-SG-1125-01) is split between batch B-1123-010 (500000) and batch B-1123-009 (96124); batch B-1124-001 is not one of the named parts.");
  });
  it("splitProblem: at least two positive parts, each consumer once, summing exactly", () => {
    const c = (id: string) => ({ kind: "payment" as const, id });
    expect(splitProblem(10n, [{ consumer: c("A"), amount: 4n }, { consumer: c("B"), amount: 6n }])).toBeNull();
    expect(splitProblem(10n, [{ consumer: c("A"), amount: 4n }, { consumer: c("B"), amount: 5n }])).toMatch(/sum to 9, not to the evidence amount 10/);
    expect(splitProblem(10n, [{ consumer: c("A"), amount: 10n }])).toMatch(/at least two parts/);
    expect(splitProblem(10n, [{ consumer: c("A"), amount: 11n }, { consumer: c("B"), amount: -1n }])).toMatch(/positive/);
    expect(splitProblem(10n, [{ consumer: c("A"), amount: 4n }, { consumer: c("A"), amount: 6n }])).toMatch(/once/);
  });
});

describe("idempotent re-run", () => {
  it("the same data with the ledger the first run wrote: same decisions, nothing new consumed, nothing released or refused", () => {
    const first = reconcile(case1());
    const again = reconcile(case1(), { consumed: asHeld(first) });
    expect(again.records.map((x) => [x.orderId, x.explanation.decision, x.explanation.ruleId])).toEqual(first.records.map((x) => [x.orderId, x.explanation.decision, x.explanation.ruleId]));
    expect(again.exceptions).toEqual(first.exceptions);
    expect(again.writeOffs).toEqual(first.writeOffs);
    expect([again.evidence.consume, again.evidence.release, again.evidence.refusals]).toEqual([[], [], []]);
    expect(again.evidence.kept).toHaveLength(first.evidence.consume.length);
  });
  it("a re-decided payment that no longer claims its evidence releases it, and another payment may then take it", () => {
    const ev = { kind: "chain_transfer" as const, key: "t", amount: 5n, label: "t" };
    const p = planEvidence([{ evidence: ev, consumer: { kind: "payment", id: "B" } }],
      [{ evidenceKind: "chain_transfer", evidenceKey: "t", evidenceAmount: 5n, share: "whole", consumerKind: "payment", consumerId: "A", amount: 5n, reDecided: true }]);
    expect(p.release.map((h) => h.consumerId)).toEqual(["A"]);
    expect(p.consume.map((c) => c.consumer.id)).toEqual(["B"]);
    expect(p.refusals).toEqual([]);
  });
  it("the guard only makes decisions stricter: with an empty ledger every case-1 decision is the engine's own", () => {
    const r = reconcile(case1());
    expect(r.records.every((x) => x.explanation.ruleId !== SINGLE_USE_RULE)).toBe(true);
  });
});
