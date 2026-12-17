import { describe, expect, it } from "vitest";
import { explainMatch, decidingEvidence, BAND_RULE, type MatchBand } from "../../../src/lib/clearline/merchant/explain";
import { reconcile, RULES } from "../../../src/lib/clearline/merchant";
import { TARGET_POLICY, computeTruth, smallWorld, toReconcileInput } from "../../../src/lib/clearline/synthetic";
import { closes } from "../../../src/lib/clearline/synthetic/score";
import type { MatchRecord } from "../../../src/lib/clearline/merchant/types";

const base = (over: Partial<MatchRecord["explanation"]> = {}, transfers = 1): MatchRecord => ({
  label: "Test mode · illustrative data",
  orderId: "INV-1042",
  chain: {
    transfers: Array.from({ length: transfers }, (_, i) => ({
      network: "tron", txHash: `0xabc${i}`, logIndex: 0, tokenContract: "T", from: "TFrom", to: "TTo",
      amountBaseUnits: 1_000_000_000n, decimals: 6, block: 1, timestamp: "2026-11-03T02:00:00Z", confirmations: 30,
      symbol: "USDT", senderFacts: [], pathFacts: [],
    })),
    pending: [],
  },
  provider: { records: [], note: "provider statuses are claims, not proof" },
  bank: { status: "not_in_batch", batchIds: [], bankLineIds: [], batchTied: false, settlementVerified: false, bankLineLabels: [], evidence: "none", settled: false },
  ledger: {
    invoice: { orderId: "INV-1042", entityId: "e1", amountMinor: 100000n, currency: "USD", status: "open" },
    creditedMinor: 100000n, openBalanceMinor: 0n, customerOverpaymentMinor: 0n, balanceState: "fully_credited", balanceLabel: "Fully credited",
  },
  explanation: { decision: "matched", decidingStep: 4, ruleId: "M4.amount.exact", differences: [], history: [
    { step: 2, ruleId: "M2.reference.deposit_address", outcome: "pass", detail: "deposit address" },
    { step: 4, ruleId: "M4.amount.exact", outcome: "pass", detail: "exact" },
  ], ...over },
});

describe("explainMatch: one plain-English sentence and a High/Medium/Low band", () => {
  it("an exact match is High and names the invoice, amount and transfer count", () => {
    const e = explainMatch(base());
    expect(e.band).toBe<MatchBand>("High");
    expect(e.sentence).toBe("Matched to INV-1042: 1 final on-chain transfer for the full USD 1,000.00, no difference.");
    expect(e.rulesFired).toEqual(["M2.reference.deposit_address", "M4.amount.exact"]);
  });

  it("a match with a difference is Medium and states each difference, signed", () => {
    const e = explainMatch(base({ decision: "matched_with_difference", differences: [
      { id: "d1", type: "sender_side_fee", amountMinor: -120n, currency: "USD", reason: "fee", ruleId: "M4.difference.sender_fee" },
    ] }));
    expect(e.band).toBe("Medium");
    expect(e.sentence).toBe("Matched to INV-1042 with a difference within your policy: sender-side fee −USD 1.20.");
  });

  it("review is Low, never closes, and says what would decide it", () => {
    const e = explainMatch(base({ decision: "suggested_for_review", ruleId: "M3.provider.no_record" }));
    expect(e.band).toBe("Low");
    expect(e.sentence).toMatch(/^Not closed: INV-1042 needs a person to check it\. /);
    expect(e.sentence).toContain("A final, referenced transfer has no provider record.");
  });

  it("an exception is Low and gives the rule's reason", () => {
    const e = explainMatch(base({ decision: "exception", ruleId: "M1.identity.lookalike_token", decidingStep: 1 }, 0));
    expect(e.band).toBe("Low");
    expect(e.sentence).toBe("Exception on INV-1042: Same symbol as a configured token but a different contract.");
  });

  it("is deterministic: the same record gives the same words", () => {
    expect(explainMatch(base())).toEqual(explainMatch(base()));
  });

  it("says what evidence would decide a payment that is not closed, and nothing for a closed one", () => {
    expect(explainMatch(base({ decision: "suggested_for_review", ruleId: "M3.provider.no_record" })).wouldDecide)
      .toBe("The provider's record for this exact transaction, including its log index and received amount.");
    expect(explainMatch(base({ decision: "exception", ruleId: "M1.identity.lookalike_token" })).wouldDecide).toMatch(/issuer's own USDT or USDC contract/);
    expect(explainMatch(base()).wouldDecide).toBeUndefined();
  });

  it("every engine rule has deciding evidence", () => {
    for (const id of Object.keys(RULES)) expect(decidingEvidence(id), id).toBeTruthy();
  });

  it("documents the band rule", () => {
    expect(Object.keys(BAND_RULE).sort()).toEqual(["High", "Low", "Medium"]);
  });
});

describe("explainMatch on the synthetic small world (fictional data)", () => {
  const world = smallWorld();
  const truth = computeTruth(world, TARGET_POLICY);
  const records = world.entitySpecs.flatMap((e) => reconcile(toReconcileInput(world, e.id)).records);

  it("every record gets a non-empty sentence that names its order", () => {
    expect(records.length).toBeGreaterThan(0);
    for (const r of records) {
      const e = explainMatch(r);
      expect(e.sentence.length).toBeGreaterThan(20);
      expect(e.sentence).toContain(r.orderId);
      if (e.band === "Low") expect(e.wouldDecide, r.explanation.ruleId).toBeTruthy();
    }
  });

  it("High and Medium appear only on orders the ground truth lets close (0 confident wrong closes)", () => {
    for (const r of records) {
      const band = explainMatch(r).band;
      const t = truth.orders.find((o) => o.orderId === r.orderId);
      if (!t || t.decision === "not_evaluated") continue;
      if (band !== "Low") expect(closes(t.decision)).toBe(true);
    }
  });
});
