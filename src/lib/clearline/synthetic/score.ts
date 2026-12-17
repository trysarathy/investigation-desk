/**
 * v3 benchmark scoring: one engine run on a synthetic world against its ground truth (truth.ts), as the numbers
 * docs/MATCHING_EVALS.md reports. Pure: no I/O, no clock.
 *
 *  - falseAttachments: a transfer the engine put on an order that the truth says belongs elsewhere (or nowhere).
 *    This is the "false match" count; the target is 0.
 *  - falseAutoCloses: an order the engine CLOSED by itself (matched / matched_with_difference) where the truth says
 *    it must stay open (suggested_for_review, exception or any_non_closing). Also a target of 0.
 *  - autoMatched: orders the engine closed by itself. autoMatchRate is over orders the truth says are closable
 *    ("non-ambiguous"), so a world full of planted problems does not lower the rate by design.
 *  - decisionAgreement: the engine's decision equals the truth's (any_non_closing accepts any non-closing decision;
 *    not_evaluated orders are left out).
 */
import type { Decision } from "../merchant/types";
import { pairKey, type SyntheticTruth } from "./truth";
import { transferKey } from "./world";

const CLOSING: readonly Decision[] = ["matched", "matched_with_difference"];
export const closes = (d: string): boolean => (CLOSING as readonly string[]).includes(d);

/** The parts of a reconcile result the score reads (merchant.reconcile's records). */
export interface ScoredRecord {
  orderId: string;
  explanation: { decision: Decision };
  chain: { transfers: readonly unknown[]; pending: readonly unknown[] };
}

export interface RunScore {
  orders: number;
  evaluated: number;
  closableByTruth: number;
  autoMatched: number;
  autoMatchedClosable: number;
  /** autoMatchedClosable / closableByTruth, 0..1 (NaN when nothing is closable). */
  autoMatchRate: number;
  falseAttachments: number;
  falseAutoCloses: number;
  decisionAgreement: number;
  disagreements: { orderId: string; engine: Decision; truth: string }[];
  byDecision: Record<Decision, number>;
}

export function scoreRun(truth: SyntheticTruth, records: readonly ScoredRecord[]): RunScore {
  const truthOf = new Map(truth.orders.map((o) => [o.orderId, o]));
  const byDecision: Record<Decision, number> = { matched: 0, matched_with_difference: 0, suggested_for_review: 0, exception: 0 };
  let evaluated = 0, closableByTruth = 0, autoMatched = 0, autoMatchedClosable = 0, falseAttachments = 0, falseAutoCloses = 0, agree = 0;
  const disagreements: RunScore["disagreements"] = [];
  for (const rec of records) {
    const d = rec.explanation.decision;
    byDecision[d]++;
    for (const t of [...rec.chain.transfers, ...rec.chain.pending]) {
      if (!truth.correctPairs.has(pairKey(transferKey(t as Parameters<typeof transferKey>[0]), rec.orderId))) falseAttachments++;
    }
    const t = truthOf.get(rec.orderId);
    if (closes(d)) autoMatched++;
    if (!t || t.decision === "not_evaluated") continue;
    evaluated++;
    const truthCloses = closes(t.decision);
    if (truthCloses) closableByTruth++;
    if (closes(d) && truthCloses) autoMatchedClosable++;
    if (closes(d) && !truthCloses) falseAutoCloses++;
    const ok = t.decision === "any_non_closing" ? !closes(d) : t.decision === d;
    if (ok) agree++; else disagreements.push({ orderId: rec.orderId, engine: d, truth: t.decision });
  }
  return {
    orders: records.length, evaluated, closableByTruth, autoMatched, autoMatchedClosable,
    autoMatchRate: closableByTruth ? autoMatchedClosable / closableByTruth : Number.NaN,
    falseAttachments, falseAutoCloses, decisionAgreement: agree, disagreements, byDecision,
  };
}
