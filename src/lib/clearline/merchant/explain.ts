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

/**
 * WOW 2: for a payment that is not closed, the evidence that would decide it. Ordered: the first matching prefix
 * wins, so specific rules come before their area. Every rule in RULES has an entry (tested).
 */
const DECIDING_EVIDENCE: readonly (readonly [string, string])[] = [
  ["M1.chain.", "A fresh read of the transaction from the chain (retried on the next run), or a person checking it on a block explorer."],
  ["M1.identity.network_disabled", "Whether this network should be enabled for your company (Connect → Wallets)."],
  ["M1.identity.unknown_token", "The token contract: only the issuer's own USDT or USDC contract on that network counts as payment."],
  ["M1.identity.lookalike_token", "The token contract: only the issuer's own USDT or USDC contract on that network counts as payment."],
  ["M1.identity.wrong_network", "Which network the customer meant to pay on, and whether the funds can be recovered on the network they used."],
  ["M1.identity.address_poisoning", "The full sending or receiving address compared character by character with the customer's known wallet."],
  ["M1.identity.issuer_", "The token issuer's freeze status for the address, read again from the issuer's contract."],
  ["M1.finality.", "More confirmations on the chain: it is decided automatically once the transfer is final."],
  ["M2.reference.wrong_network", "Which network the customer meant to pay on, and whether the funds can be recovered on the network they used."],
  ["M2.reference.address_poisoning", "The full receiving address compared character by character with this invoice's deposit address."],
  ["M2.reference.no_chain_transfer", "The transaction hash from the provider or the customer, so the transfer can be found on the chain."],
  ["M2.reference.", "A provider record naming this transaction, or the customer confirming which invoice they paid."],
  ["M3.currency.", "The invoice or quote with the currency or token the customer was asked to pay in."],
  ["M3.direction.", "What the outgoing transfer was for (a refund, a sweep or a payout), from your own records."],
  ["M3.window.", "The provider's re-quote, or the customer's confirmation that this transfer pays this invoice."],
  ["M3.quote.", "The quote terms (rate, quoted amount and validity window) from the provider's export."],
  ["M3.provider.", "The provider's record for this exact transaction, including its log index and received amount."],
  ["M3.batch.", "The provider's settlement report listing this payment's batch."],
  ["M4.provider.", "The provider's record for this exact transaction, including its log index and received amount."],
  ["M4.partial.", "The remaining payment from the customer: it closes when the total is met."],
  ["M4.token_priced.", "The token and amount the invoice was priced in, and a recorded rate for its value."],
  ["M4.exact.", "The quote terms or token price this invoice was issued with."],
  ["M4.tolerance.", "Your decision on the difference: accept it under your policy, ask the customer, or write it off."],
  ["M4.match.", "Nothing more: the amount equals the invoice."],
  ["M5.evidence.", "Which single payment this transfer, bank line or settlement line belongs to (evidence is used once)."],
  ["M5.grouping.", "A settlement report that links this payment to its batch."],
  ["M5.bank.", "A bank-authenticated statement line, or a second person confirming the imported line."],
  ["M5.", "The bank statement line and settlement report for the batch, so the batch ties to the cent."],
];

export const decidingEvidence = (ruleId: string): string | undefined => DECIDING_EVIDENCE.find(([p]) => ruleId.startsWith(p))?.[1];

export interface MatchExplanation {
  sentence: string; band: MatchBand; rulesFired: string[];
  /** Low band only: the evidence that would decide this payment. */
  wouldDecide?: string;
}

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
      return { band: "Low", rulesFired, sentence: `Not closed: ${rec.orderId} needs a person to check it. ${ruleText(ex.ruleId)}`, wouldDecide: decidingEvidence(ex.ruleId) };
    case "exception":
      return { band: "Low", rulesFired, sentence: `Exception on ${rec.orderId}: ${ruleText(ex.ruleId)}`, wouldDecide: decidingEvidence(ex.ruleId) };
  }
}
