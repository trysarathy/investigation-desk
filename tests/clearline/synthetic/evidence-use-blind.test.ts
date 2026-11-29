/**
 * v1/ledger-grade part 3: the blind test's month (the same seed as tests/e2e-merchant/blind.spec.ts) with the
 * single-use guard on: no evidence is consumed twice, no evidence reuse is refused (the data has none), every consumed
 * transfer is one the truth pairs with its order (zero wrong matches), and a re-run with the ledger the first run wrote
 * consumes nothing new and decides the same. Synthetic · fictional data.
 */
import { describe, expect, it } from "vitest";
import { reconcile } from "@/lib/clearline/merchant";
import type { HeldConsumption } from "@/lib/clearline/merchant/evidence-use";
import { pairKey } from "@/lib/clearline/synthetic";
import { blindInput, perPaymentLines } from "../../fixtures/synthetic/blind-input";
import { blindWorld } from "../../e2e-merchant/blind-world";

describe("single-use evidence on the blind month", () => {
  const { world, truth } = blindWorld();
  for (const withLines of [false, true]) {
    it(`${withLines ? "per-payment file" : "totals only"}: each evidence consumed once, none refused, idempotent`, () => {
      for (const e of world.entitySpecs) {
        const base = blindInput(world, e.id);
        const input = withLines ? { ...base, settlementPaymentLines: perPaymentLines(world, base) } : base;
        const r = reconcile(input);
        expect(r.evidence.refusals, e.id).toEqual([]);
        const keys = r.evidence.consume.map((c) => `${c.evidence.kind}#${c.evidence.key}`);
        expect(new Set(keys).size, `${e.id}: no evidence consumed twice`).toBe(keys.length);
        for (const c of r.evidence.consume.filter((x) => x.evidence.kind === "chain_transfer"))
          expect(truth.correctPairs.has(pairKey(c.evidence.key, c.consumer.id)), `${c.consumer.id} ← ${c.evidence.key}`).toBe(true);
        expect(r.evidence.consume.length).toBeGreaterThan(0);
        const held: HeldConsumption[] = r.evidence.consume.map((c) => ({ evidenceKind: c.evidence.kind, evidenceKey: c.evidence.key, evidenceAmount: c.evidence.amount, share: "whole",
          consumerKind: c.consumer.kind, consumerId: c.consumer.id, amount: c.evidence.amount, reDecided: true }));
        const again = reconcile(input, { consumed: held });
        expect([again.evidence.consume.length, again.evidence.release.length, again.evidence.refusals.length]).toEqual([0, 0, 0]);
        expect(again.records.map((x) => x.explanation.ruleId)).toEqual(r.records.map((x) => x.explanation.ruleId));
      }
    });
  }
});
