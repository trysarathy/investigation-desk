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
import { abs, bpsOf, fmtFiat, fmtToken, maxBig, minBig, sum, toFiatMinor } from "./amounts";
import { active } from "./rules";
import type { Attention, ConfirmedAllocation, Decision, DifferenceType, ExceptionItem, FiatCurrency, MatchRecord, MerchantPolicy, ReconcileInput, TokenRef } from "./types";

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

/** Why the confirmed allocations of a record cannot settle it, or undefined when they can (`anySum`: ignoring whether they add up). */
function blocker(rec: MatchRecord, mine: readonly ConfirmedAllocation[], input: ReconcileInput, anySum = false): string | undefined {
  const settled = sum(mine.map((a) => a.amountMinor));
  const inv = rec.ledger.invoice;
  if (inv.price) return "the invoice is priced in a token; split payments cover fiat invoices only";
  if (settled !== inv.amountMinor && !anySum) return `the confirmed parts settle ${fmtFiat(settled, inv.currency)} of ${fmtFiat(inv.amountMinor, inv.currency)}`;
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

/** B4: a proposed allocation not confirmed within this many days is reported (allocation_open). [ASSUMPTION: 3 days] */
export const ALLOCATION_OPEN_DAYS = 3;
const RANK: Record<Decision, number> = { matched: 0, matched_with_difference: 1, suggested_for_review: 2, exception: 3 };
/** `explains`: the confirmed split explains what arrived (every check but the sum passed), so its finding replaces an amount-only one. */
type Raise = { type: DifferenceType; amountMinor: bigint; decision: Decision; ruleId: "M4.allocation.over_allocated" | "M4.allocation.remainder" | "M4.allocation.open"; reason: string; attention: Attention; explains?: true; token?: NonNullable<MatchRecord["explanation"]["differences"][number]["token"]> };

/**
 * B4: the typed differences of split payments, each with an owner and an exception. Only ever makes a decision
 * stricter: over-allocated → exception; part of an invoice or a payment left, or a split waiting too long → review.
 * One exception: where a confirmed split explains what arrived and steps 1-4 failed on the amount alone (as for
 * M4.allocation.confirmed), the part left of the invoice replaces that amount-only finding (review, not "nothing arrived").
 * `replaced` lists the orders whose engine exception that finding replaces.
 */
export function allocationExceptions(records: MatchRecord[], input: ReconcileInput): { exceptions: ExceptionItem[]; replaced: Set<string> } {
  const all = input.allocations ?? [], overdue = input.overdueAllocations ?? [];
  const out: ExceptionItem[] = [], replaced = new Set<string>();
  if (!all.length && !overdue.length) return { exceptions: out, replaced };
  const byPayment = new Map<string, bigint>();
  for (const a of all) byPayment.set(a.paymentKey, (byPayment.get(a.paymentKey) ?? 0n) + a.amountBaseUnits);
  for (const rec of records) {
    const inv = rec.ledger.invoice, cur = inv.currency;
    if (inv.price) continue;
    const mine = all.filter((a) => a.orderId === rec.orderId);
    const settled = sum(mine.map((a) => a.amountMinor));
    const raises: Raise[] = [];
    if (settled > inv.amountMinor && active("M4.allocation.over_allocated")) raises.push({ type: "over_allocated", amountMinor: settled - inv.amountMinor, decision: "exception", ruleId: "M4.allocation.over_allocated",
      reason: `Confirmed allocations settle ${fmtFiat(settled, cur)} of a ${fmtFiat(inv.amountMinor, cur)} invoice: ${fmtFiat(settled - inv.amountMinor, cur)} too much.`,
      attention: { owner: "Finance Controller", reason: `${rec.orderId} is allocated ${fmtFiat(settled - inv.amountMinor, cur)} more than the invoice.`, nextStep: "Release the wrong allocation and propose the right split; another person confirms it." } });
    else if (settled > 0n && settled < inv.amountMinor && rec.explanation.decision !== "matched" && blocker(rec, mine, input, true) === undefined && active("M4.allocation.remainder")) raises.push({ type: "allocation_remainder", amountMinor: settled - inv.amountMinor, decision: "suggested_for_review", ruleId: "M4.allocation.remainder", explains: true,
      reason: `Confirmed allocations settle ${fmtFiat(settled, cur)}; ${fmtFiat(inv.amountMinor - settled, cur)} of the invoice is still open.`,
      attention: { owner: "Payment Operations", reason: `${fmtFiat(inv.amountMinor - settled, cur)} of ${rec.orderId} is not covered by any confirmed allocation.`, nextStep: "Find the payment for the rest and propose its allocation, or chase the customer." } });
    // a payment this order received, only partly allocated: the rest is the customer's money with no invoice yet
    const quote = input.quotes.find((q) => q.orderId === rec.orderId && !q.unknown?.length);
    for (const t of rec.chain.transfers) {
      const k = paymentKeyOf(t), used = byPayment.get(k);
      if (used === undefined || used >= t.amountBaseUnits || !active("M4.allocation.remainder")) continue;
      const left = t.amountBaseUnits - used;
      raises.push({ type: "allocation_remainder", amountMinor: quote ? toFiatMinor(left, t.decimals, quote.rate, cur) : 0n, decision: "suggested_for_review", ruleId: "M4.allocation.remainder",
        token: { network: t.network, contract: t.tokenContract, symbol: t.symbol, decimals: t.decimals, baseUnits: left },
        reason: `Payment ${k} is split, but ${fmtToken(left, t.decimals, t.symbol)} of it is not allocated to any invoice.`,
        attention: { owner: "Payment Operations", reason: `${fmtToken(left, t.decimals, t.symbol)} of a split payment ${rec.orderId} received is not allocated.`, nextStep: "Allocate the rest to the invoice it pays, or record it as a customer overpayment." } });
    }
    for (const o of overdue.filter((x) => x.orderId === rec.orderId)) if (active("M4.allocation.open")) raises.push({ type: "allocation_open", amountMinor: o.amountMinor, decision: "suggested_for_review", ruleId: "M4.allocation.open",
      reason: `${fmtFiat(o.amountMinor, cur)} from ${o.paymentKey} was proposed ${o.proposedAt.slice(0, 10)} and is still not confirmed after ${ALLOCATION_OPEN_DAYS} days.`,
      attention: { owner: "Finance Controller", reason: `A split of ${o.paymentKey} for ${rec.orderId} has waited more than ${ALLOCATION_OPEN_DAYS} days for confirmation.`, nextStep: "An Approver (not the person who proposed it) confirms or releases it." } });
    if (!raises.length) continue;
    const differences = [...rec.explanation.differences];
    for (const r of raises) differences.push({ id: `${rec.orderId}.A${differences.length + 1}`, type: r.type, amountMinor: r.amountMinor, currency: cur, reason: r.reason, ruleId: r.ruleId, ...(r.token ? { token: r.token } : {}) });
    const top = raises.reduce((a, b) => (RANK[b.decision] > RANK[a.decision] ? b : a));
    // over-allocation names itself over an equally strict finding; an explaining remainder replaces an amount-only one
    const explained = top.explains === true;
    const stricter = RANK[top.decision] > RANK[rec.explanation.decision] || (top.type === "over_allocated" && RANK[top.decision] === RANK[rec.explanation.decision]) || explained;
    if (explained && rec.explanation.decision === "exception") replaced.add(rec.orderId);
    if (explained) differences.splice(0, rec.explanation.differences.length); // the amount-only differences the split explains
    rec.explanation = { ...rec.explanation, differences, ...(stricter ? { decision: top.decision, decidingStep: 4 as const, ruleId: top.ruleId } : {}),
      history: [...rec.explanation.history, ...raises.map((r) => ({ step: 4 as const, ruleId: r.ruleId, outcome: "fail" as const, detail: r.reason }))] };
    if (stricter || !rec.attention) rec.attention = top.attention;
    if (explained) rec.ledger = { ...rec.ledger, creditedMinor: settled, openBalanceMinor: inv.amountMinor - settled, customerOverpaymentMinor: 0n, balanceState: "part_paid", balanceLabel: "part paid" };
    for (const r of raises) out.push({ id: `EX-${rec.orderId}-${r.type}${r.token ? "-payment" : ""}`, step: 4, ruleId: r.ruleId, orderId: rec.orderId, ...r.attention });
  }
  return { exceptions: out, replaced };
}
