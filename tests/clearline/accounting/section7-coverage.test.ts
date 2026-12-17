/**
 * v3 Step 4 (master prompt §7): every posting case §7 names either has a balanced proposed journal on the synthetic
 * month (fictional data) carrying the account that case needs, or an explicit "no entry" reason with its
 * POSTING_RULES.md reference. Nothing here posts; every proposal stays pending sign-off.
 */
import { describe, expect, it } from "vitest";
import { SECTION7_COVERAGE, proposeJournals, reconcile, type JournalProposal } from "../../../src/lib/clearline/merchant";
import { localDate } from "../../../src/lib/clearline/merchant/amounts";
import { TARGET_POLICY, computeTruth, monthWorld, toReconcileInput } from "../../../src/lib/clearline/synthetic";

const balanced = (j: JournalProposal) =>
  j.lines.filter((l) => l.side === "debit").reduce((a, l) => a + l.amountMinor, 0n) ===
  j.lines.filter((l) => l.side === "credit").reduce((a, l) => a + l.amountMinor, 0n);

describe("master prompt §7: every posting case is covered", () => {
  const world = monthWorld();
  const truth = computeTruth(world, TARGET_POLICY);
  const scenarioOf = new Map(truth.orders.map((o) => [o.orderId, o.scenario as string]));
  const journals = world.entitySpecs.flatMap((e) => {
    const input = toReconcileInput(world, e.id);
    return proposeJournals(input, reconcile(input));
  });

  it("lists the ten §7 cases exactly once", () => {
    expect(SECTION7_COVERAGE.map((c) => c.id)).toEqual([
      "receipt", "partial", "overpayment_credit", "underpayment_within_policy", "underpayment_outside_policy",
      "provider_fee", "network_fee", "fx_difference", "settlement_to_bank", "refund_record_only",
    ]);
    for (const c of SECTION7_COVERAGE) expect(c.postingRulesRef, c.id).toMatch(/POSTING_RULES\.md/);
  });

  for (const c of SECTION7_COVERAGE) {
    it(`${c.id}: ${"noEntry" in c ? "explicit no-entry reason" : "balanced proposal with the right line"}`, () => {
      if ("noEntry" in c) {
        expect(c.noEntry.length, c.id).toBeGreaterThan(20);
        if (c.mustNotUse) for (const j of journals) for (const l of j.lines) {
          if (c.mustNotUse.scenario && (!l.orderId || scenarioOf.get(l.orderId) !== c.mustNotUse.scenario)) continue;
          expect(l.account, `${c.id} ${j.id}`).not.toBe(c.mustNotUse.account);
        }
        return;
      }
      const { kind, scenario, account, side } = c.entry;
      const hits = journals.filter((j) => j.kind === kind && j.lines.some((l) =>
        l.account === account && l.side === side && (!scenario || (l.orderId && scenarioOf.get(l.orderId) === scenario))));
      expect(hits.length, `${c.id}: no ${kind} journal with ${side} ${account}${scenario ? ` on a ${scenario} order` : ""}`).toBeGreaterThan(0);
      for (const j of hits) {
        expect(balanced(j), j.id).toBe(true);
        expect(j.postingRuleStatus).toBe("pending_sign_off");
      }
    });
  }

  it("partial: the payments on a completed partial order credit AR exactly the invoice, never more", () => {
    const partial = truth.orders.filter((o) => o.scenario === "partial_completed").map((o) => o.orderId);
    expect(partial.length).toBeGreaterThan(0);
    let checked = 0;
    for (const id of partial) {
      const ar = journals.flatMap((j) => j.lines).filter((l) => l.orderId === id && l.account === "accounts_receivable" && l.side === "credit");
      if (ar.length < 2) continue; // only orders paid in two or more parts
      checked++;
      const inv = world.orders.find((o) => o.orderId === id)!;
      expect(ar.reduce((a, l) => a + l.amountMinor, 0n) <= inv.invoice.amountMinor, id).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
  });

  // §7: "uses the org's base currency and timezone for the posting date ... and links back to its evidence".
  it("every journal links back to its evidence and is dated in the entity's own timezone", () => {
    let dated = 0;
    for (const e of world.entitySpecs) {
      const input = toReconcileInput(world, e.id);
      const result = reconcile(input);
      for (const j of proposeJournals(input, result)) {
        expect(j.currency, j.id).toBe(input.entity.functionalCurrency);
        expect(j.evidence.orderIds.length > 0 || !!j.evidence.batchId, `${j.id} has no evidence link`).toBe(true);
        if (j.kind === "provider_confirmation") {
          expect(j.evidence.txHashes.length, j.id).toBe(1);
          const t = result.records.flatMap((r) => r.chain.transfers).find((x) => x.txHash === j.evidence.txHashes[0])!;
          expect(j.entryDate, j.id).toBe(localDate(t.timestamp, input.entity.timeZone.utcOffsetMinutes));
          dated++;
        } else if (j.kind === "settlement" || j.kind === "refund") {
          expect(j.entryDate, j.id).toBe(input.bankLines.find((l) => l.bankLineId === j.evidence.bankLineId)!.valueDate);
          dated++;
        }
      }
    }
    expect(dated).toBeGreaterThan(100);
  });
});
