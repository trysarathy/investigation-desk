/**
 * B2: split payments. Two pure pieces.
 *  - suggestAllocations: how one payment could be split across open invoices. Reference first (the invoice whose
 *    deposit address it reached), then exact sums of other open invoices in the same currency and token within the
 *    tolerance band, then dates (oldest invoices first). It only PROPOSES: a person adopts it and another confirms it.
 *    When two splits are equally good it suggests nothing rather than guess.
 *  - applyAllocations: the engine pass. Only allocations two people confirmed are given to it (ReconcileInput.allocations).
 *    An invoice whose confirmed parts add up exactly to it, all from final transfers Clearline read on chain, is matched
 *    (M4.allocation.confirmed), but only where steps 1-4 failed on the amount alone. It never overrides a chain, token,
 *    reference, provider or batch finding, and never lowers a decision on its own say-so.
 * Amounts are integers throughout: token base units and fiat minor units.
 */
import { abs, bpsOf, fmtFiat, maxBig, minBig, sum, toFiatMinor } from "./amounts";
import { active } from "./rules";
import type { ConfirmedAllocation, DifferenceType, FiatCurrency, MatchRecord, MerchantPolicy, ReconcileInput, TokenRef } from "./types";

export const paymentKeyOf = (t: { network: string; txHash: string; logIndex: number }) => `${t.network}|${t.txHash}|${t.logIndex}`;

export interface SuggestPayment { paymentKey: string; amountBaseUnits: bigint; token: TokenRef; referencedOrderId?: string }
export interface OpenInvoice {
  orderId: string; currency: FiatCurrency; issuedAt: string;
  /** What is still owed, in minor units (the invoice less confirmed allocations). */
  remainingMinor: bigint;
  /** The invoice's quote: what the remaining amount is in the token, and at which rate. */
  quote?: { token: TokenRef; quotedBaseUnits: bigint; rate: string };
}
export interface SuggestedPart { orderId: string; amountBaseUnits: bigint; amountMinor: bigint }
export type Suggestion =
  | { status: "suggested"; basis: "reference" | "reference_and_sum" | "sum"; parts: SuggestedPart[]; leftBaseUnits: bigint; reason: string }
  | { status: "none"; reason: string };

/** Most invoices considered and most in one split: the search stays small and explainable. */
export const SUGGEST_MAX_CANDIDATES = 20;
export const SUGGEST_MAX_PARTS = 4;

const sameToken = (a: TokenRef, b: TokenRef) => a.network === b.network && a.contract.toLowerCase() === b.contract.toLowerCase();

function* subsets<T>(xs: readonly T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) { yield acc; return; }
  for (let i = start; i < xs.length; i++) yield* subsets(xs, k, i + 1, [...acc, xs[i]]);
}

/** A proposal for one payment. Never closes anything: a person adopts it, another person confirms it. */
export function suggestAllocations(payment: SuggestPayment, invoices: readonly OpenInvoice[], policy: Pick<MerchantPolicy, "tolerancePct" | "toleranceAbsMinor" | "toleranceCombine">, decimals: number): Suggestion {
  const usable = invoices.filter((i) => i.remainingMinor > 0n && i.quote && sameToken(i.quote.token, payment.token));
  const ref = payment.referencedOrderId ? usable.find((i) => i.orderId === payment.referencedOrderId) : undefined;
  const currency = ref?.currency ?? usable[0]?.currency;
  if (!currency) return { status: "none", reason: "No open invoice with a quote in this token." };
  const others = usable.filter((i) => i !== ref && i.currency === currency).sort((a, b) => (a.issuedAt < b.issuedAt ? -1 : a.issuedAt > b.issuedAt ? 1 : a.orderId < b.orderId ? -1 : 1)).slice(0, SUGGEST_MAX_CANDIDATES);
  const part = (i: OpenInvoice): SuggestedPart => ({ orderId: i.orderId, amountBaseUnits: i.quote!.quotedBaseUnits, amountMinor: i.remainingMinor });
  const band = (minor: bigint) => { const p = bpsOf(minor, policy.tolerancePct); return policy.toleranceCombine === "larger" ? maxBig(p, policy.toleranceAbsMinor) : minBig(p, policy.toleranceAbsMinor); };
  const base = ref ? [ref] : [];
  const baseUnits = sum(base.map((i) => i.quote!.quotedBaseUnits));
  if (ref && baseUnits >= payment.amountBaseUnits) {
    return { status: "suggested", basis: "reference", parts: [{ ...part(ref), amountBaseUnits: payment.amountBaseUnits }], leftBaseUnits: 0n, reason: `The payment reached the deposit address issued for ${ref.orderId} and does not exceed it.` };
  }
  type Fit = { set: OpenInvoice[]; gap: bigint; oldest: string };
  let best: Fit | undefined; let tie = false;
  for (let k = 1; k <= SUGGEST_MAX_PARTS - base.length; k++) {
    for (const s of subsets(others, k)) {
      const set = [...base, ...s];
      const gap = payment.amountBaseUnits - sum(set.map((i) => i.quote!.quotedBaseUnits)); // > 0: paid more than the set
      const owed = sum(set.map((i) => i.remainingMinor));
      if (abs(toFiatMinor(abs(gap), decimals, set[set.length - 1].quote!.rate, currency)) > band(owed)) continue;
      const fit: Fit = { set, gap, oldest: s.map((i) => i.issuedAt).sort().join(",") };
      if (!best || abs(gap) < abs(best.gap) || (abs(gap) === abs(best.gap) && fit.oldest < best.oldest)) { best = fit; tie = false; }
      else if (abs(gap) === abs(best.gap) && fit.oldest === best.oldest) tie = true;
    }
    if (best) break; // fewest invoices first
  }
  if (!best) return { status: "none", reason: ref ? `No combination of ${ref.orderId} and other open invoices adds up to the payment within the tolerance band.` : "No combination of open invoices adds up to the payment within the tolerance band." };
  if (tie) return { status: "none", reason: "More than one combination of open invoices fits equally well, so none is suggested. Choose the invoices by hand." };
  const parts = best.set.map(part);
  // a short payment: the last (newest) invoice takes the shortfall, in base units and at its quote's rate
  if (best.gap < 0n) {
    const last = parts[parts.length - 1];
    const q = best.set[best.set.length - 1].quote!;
    parts[parts.length - 1] = { ...last, amountBaseUnits: last.amountBaseUnits + best.gap, amountMinor: last.amountMinor - toFiatMinor(-best.gap, decimals, q.rate, currency) };
  }
  const named = parts.map((p) => p.orderId).join(", ");
  return { status: "suggested", basis: ref ? "reference_and_sum" : "sum", parts, leftBaseUnits: best.gap > 0n ? best.gap : 0n,
    reason: `${ref ? `The payment reached ${ref.orderId}'s deposit address; with ` : "Open invoices "}${named} it adds up within the tolerance band${best.gap === 0n ? " exactly" : ""}. Oldest invoices are preferred.` };
}

const AMOUNT_ONLY = new Set<string>(["M2.reference.no_chain_transfer", "M4.tolerance.overpayment", "M4.tolerance.overpayment_beyond_band", "M4.tolerance.underpayment",
  "M4.tolerance.underpayment_beyond_band", "M4.partial.balance_link_open", "M4.tolerance.within_band", "M4.tolerance.writeoff_threshold"]);
const AMOUNT_DIFFERENCES = new Set<DifferenceType>(["overpayment", "underpayment", "sender_side_fee", "partial_payment_open"]);

/** Why the confirmed allocations of a record cannot settle it, or undefined when they can. */
function blocker(rec: MatchRecord, mine: readonly ConfirmedAllocation[], input: ReconcileInput): string | undefined {
  const settled = sum(mine.map((a) => a.amountMinor));
  const inv = rec.ledger.invoice;
  if (inv.price) return "the invoice is priced in a token; split payments cover fiat invoices only";
  if (settled !== inv.amountMinor) return `the confirmed parts settle ${fmtFiat(settled, inv.currency)} of ${fmtFiat(inv.amountMinor, inv.currency)}`;
  for (const a of mine) {
    const t = input.transfers.find((x) => paymentKeyOf(x) === a.paymentKey);
    if (!t || t.source !== "chain_client") return `payment ${a.paymentKey} is not a transfer Clearline read on chain`;
    if (!input.tokens.some((k) => sameToken(k, { network: t.network, contract: t.tokenContract }))) return `payment ${a.paymentKey} is not in a configured token`;
    const net = input.networks.find((n) => n.network === t.network);
    if (!net?.enabled) return `payment ${a.paymentKey} is on a network that is switched off`;
    if (t.confirmations < net.confirmationsRequired) return `payment ${a.paymentKey} is not final yet`;
  }
  if (!AMOUNT_ONLY.has(rec.explanation.ruleId) || rec.explanation.differences.some((d) => !AMOUNT_DIFFERENCES.has(d.type)))
    return `steps 1-4 stopped on ${rec.explanation.ruleId}, which is not about the amount alone`;
  return undefined;
}

/** The engine pass for confirmed allocations. Returns the order ids whose decision it changed. */
export function applyAllocations(records: MatchRecord[], input: ReconcileInput): Set<string> {
  const changed = new Set<string>();
  const all = input.allocations ?? [];
  if (!all.length) return changed;
  for (const rec of records) {
    const mine = all.filter((a) => a.orderId === rec.orderId);
    if (!mine.length) continue;
    const inv = rec.ledger.invoice;
    const listed = mine.map((a) => `${fmtFiat(a.amountMinor, inv.currency)} from ${a.paymentKey}`).join("; ");
    if (rec.explanation.decision === "matched") {
      rec.explanation = { ...rec.explanation, history: [...rec.explanation.history, { step: 4, ruleId: "M4.allocation.confirmed", outcome: "note", detail: `Already matched on its own payment. Confirmed allocations naming it: ${listed}.` }] };
      continue;
    }
    const why = blocker(rec, mine, input);
    if (why === undefined && active("M4.allocation.confirmed")) {
      rec.explanation = { ...rec.explanation, decision: "matched", decidingStep: 4, ruleId: "M4.allocation.confirmed", differences: [], history: [...rec.explanation.history,
        { step: 4, ruleId: "M4.allocation.confirmed", outcome: "pass", detail: `Settled by a split payment, confirmed by two people: ${listed}. Together exactly ${fmtFiat(inv.amountMinor, inv.currency)}.` }] };
      rec.ledger = { ...rec.ledger, creditedMinor: inv.amountMinor, openBalanceMinor: 0n, customerOverpaymentMinor: 0n, balanceState: "fully_credited", balanceLabel: "fully credited" };
      rec.attention = undefined;
      changed.add(rec.orderId);
    } else if (why !== undefined && active("M4.allocation.not_applied")) {
      rec.explanation = { ...rec.explanation, history: [...rec.explanation.history, { step: 4, ruleId: "M4.allocation.not_applied", outcome: "fail", detail: `Confirmed allocations (${listed}) do not settle it: ${why}.` }] };
    }
  }
  return changed;
}
