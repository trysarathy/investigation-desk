/**
 * v3 Step 3 (master prompt §6.4 and §6.6, WOW 2): one plain-English sentence per match record, a High / Medium /
 * Low band, and the rules that fired.
 *
 * Deterministic templates over facts the engine already computed. No LLM, no clock, no I/O. The band is a stated
 * rule over the engine's decision (BAND_RULE), NOT a probability: no percentage is ever shown until it is
 * calibrated on labelled data (§6.7, docs/MATCHING_EVALS.md §3). It never changes a decision.
 */
import { fmtFiat } from "./amounts";
import { RULES } from "./rules";
import type { Difference, DifferenceType, MatchRecord } from "./types";

export type MatchBand = "High" | "Medium" | "Low";

export const BAND_RULE: Readonly<Record<MatchBand, string>> = {
  High: "The engine matched the payment with no difference: every transfer is final and the amount equals the invoice.",
  Medium: "The engine matched the payment with a difference inside the tenant's policy; the difference is listed.",
  Low: "The engine did not close the payment (review or exception): a person decides. Never auto-closed.",
};

const DIFF_WORDS: Readonly<Record<DifferenceType, string>> = {
  sender_side_fee: "sender-side fee",
  underpayment: "underpaid",
  overpayment: "overpaid",
  requote_after_expiry: "re-quoted after the quote expired",
  rate_difference: "exchange-rate difference",
  provider_fee: "provider fee",
  refund_netted: "refund netted in settlement",
  timing_prior_batch: "settled in an earlier batch",
  timing_next_batch: "settled in the next batch",
  held_by_provider: "held by the provider",
  partial_payment_open: "part paid, balance still open",
  unexplained: "unexplained difference",
  price_token_mismatch: "paid in a different token",
  price_token_amount: "token amount differs",
};

/** Strip internal release tags ("A3: ", "v3: ", "B-05: ") so the sentence reads plainly. */
const plain = (t: string): string => {
  const s = t.replace(/^(?:[A-Z]\d+|[A-Z]-\d+|v\d+|rc\d+)(?:\s*\([^)]*\))?:\s*/, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const signed = (d: Difference): string => {
  const s = fmtFiat(d.amountMinor < 0n ? -d.amountMinor : d.amountMinor, d.currency);
  return d.amountMinor < 0n ? `−${s}` : d.amountMinor > 0n ? `+${s}` : s;
};

const ruleText = (id: string): string => {
  const r = (RULES as Record<string, { text: string }>)[id];
  return r ? plain(r.text) : `Rule ${id}.`;
};

export interface MatchExplanation { sentence: string; band: MatchBand; rulesFired: string[] }

export function explainMatch(rec: MatchRecord): MatchExplanation {
  const ex = rec.explanation;
  const rulesFired = [...new Set(ex.history.filter((h) => h.outcome === "pass").map((h) => h.ruleId))];
  const inv = rec.ledger.invoice;
  const n = rec.chain.transfers.length;
  const transfers = `${n} final on-chain transfer${n === 1 ? "" : "s"}`;
  switch (ex.decision) {
    case "matched": {
      const amount = inv.price ? "the full token price" : `the full ${fmtFiat(inv.amountMinor, inv.currency)}`;
      return { band: "High", rulesFired, sentence: `Matched to ${rec.orderId}: ${transfers} for ${amount}, no difference.` };
    }
    case "matched_with_difference": {
      const diffs = ex.differences.map((d) => `${DIFF_WORDS[d.type]} ${signed(d)}`).join("; ");
      return { band: "Medium", rulesFired, sentence: `Matched to ${rec.orderId} with a difference within your policy: ${diffs || "see the listed differences"}.` };
    }
    case "suggested_for_review":
      return { band: "Low", rulesFired, sentence: `Not closed: ${rec.orderId} needs a person to check it. ${ruleText(ex.ruleId)}` };
    case "exception":
      return { band: "Low", rulesFired, sentence: `Exception on ${rec.orderId}: ${ruleText(ex.ruleId)}` };
  }
}
