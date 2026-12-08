/**
 * Split payments (feat/split-payments): one payment may pay several invoices, and several payments may pay one
 * invoice. Pure and deterministic: no clock, no I/O, BigInt minor units only.
 *
 *  - suggestSplit: when no single open invoice matches a payment within tolerance, look for a set of open invoices
 *    (same reference prefix as the payment's own invoice, issued inside the date window) whose total equals the payment
 *    within the same tolerance. The result is only a SUGGESTION (rule M4.split.sum): nothing is allocated until a
 *    person saves it and a different person approves it.
 *  - invoicePaidState: an invoice is paid when its APPROVED allocations reach its amount within tolerance. A remainder
 *    outside tolerance is a typed difference: partial_remainder (short) or over_allocated (beyond the amount).
 *  - checkAllocations: refuses a set that allocates more than the payment (or more than an invoice) beyond tolerance.
 *
 * Tolerance is the entity's existing band (M4.tolerance.within_band): the larger (or smaller) of tolerance_bps of the
 * amount and the fixed amount, computed on the amount being settled (the payment for a split, the invoice for paid).
 */
import { abs, bpsOf, fmtFiat, maxBig, minBig, sum } from "./amounts";
import type { FiatCurrency, MerchantPolicy } from "./types";

export const SPLIT_RULE = "M4.split.sum" as const;
export const MANUAL_RULE = "M4.split.manual" as const;
export type AllocationRuleId = typeof SPLIT_RULE | typeof MANUAL_RULE;
/** At most this many candidate invoices are searched (2^10 subsets), so the search stays fast. */
export const MAX_SPLIT_INVOICES = 10;
/** [ASSUMPTION] invoices issued up to 90 days before the payment, or up to 1 day after it, are in the window. */
export const SPLIT_WINDOW_DAYS_BEFORE = 90;
export const SPLIT_WINDOW_DAYS_AFTER = 1;
const DAY_MS = 86_400_000;

export type TolerancePolicy = Pick<MerchantPolicy, "tolerancePct" | "toleranceAbsMinor" | "toleranceCombine">;

/** The existing band (M4.tolerance.within_band) on an amount. */
export function toleranceBand(amountMinor: bigint, policy: TolerancePolicy): bigint {
  const pct = bpsOf(amountMinor, policy.tolerancePct);
  return policy.toleranceCombine === "larger" ? maxBig(pct, policy.toleranceAbsMinor) : minBig(pct, policy.toleranceAbsMinor);
}

/**
 * The reference prefix of an order ID: everything before its final run of digits, without trailing separators.
 * "INV-ACME-1001" → "INV-ACME"; "BK-25102" → "BK"; an ID with no letters before its digits has no prefix ("").
 */
export function referencePrefix(orderId: string): string {
  return orderId.replace(/\d+$/, "").replace(/[-_./\s]+$/, "");
}

export interface SplitPayment {
  paymentId: string;
  amountMinor: bigint;
  currency: FiatCurrency;
  /** When the payment was made (ISO). */
  at: string;
  /** The invoice the provider record names (its quote's or link's order), if any. */
  anchorOrderId: string | null;
}

export interface OpenInvoice {
  orderId: string;
  currency: string;
  /** What is still open on the invoice: its amount less approved allocations. */
  remainingMinor: bigint;
  issuedAt: string;
}

export interface SplitSuggestion {
  ruleId: typeof SPLIT_RULE;
  paymentId: string;
  currency: FiatCurrency;
  allocations: { orderId: string; amountMinor: bigint }[];
  totalMinor: bigint;
  /** payment − total: positive = the payment exceeds the invoices (inside tolerance). */
  differenceMinor: bigint;
  bandMinor: bigint;
  candidatesSearched: number;
  explanation: string;
}

export type SplitOutcome =
  | { kind: "single_match"; orderId: string; reason: string }
  | { kind: "suggestion"; suggestion: SplitSuggestion }
  | { kind: "none"; reason: string };

function inWindow(issuedAt: string, at: string): boolean {
  const i = Date.parse(issuedAt);
  const p = Date.parse(at);
  if (!Number.isFinite(i) || !Number.isFinite(p)) return false;
  return i >= p - SPLIT_WINDOW_DAYS_BEFORE * DAY_MS && i <= p + SPLIT_WINDOW_DAYS_AFTER * DAY_MS;
}

/** Suggest a set of open invoices a payment pays. Never allocates; see the file comment. */
export function suggestSplit(payment: SplitPayment, invoices: readonly OpenInvoice[], policy: TolerancePolicy): SplitOutcome {
  const band = toleranceBand(payment.amountMinor, policy);
  const cur = payment.currency;
  const open = invoices.filter((i) => i.currency === cur && i.remainingMinor > 0n);
  const single = open.filter((i) => abs(payment.amountMinor - i.remainingMinor) <= band)
    .sort((a, b) => Number(abs(payment.amountMinor - a.remainingMinor) - abs(payment.amountMinor - b.remainingMinor)) || (a.orderId === payment.anchorOrderId ? -1 : b.orderId === payment.anchorOrderId ? 1 : 0));
  if (single.length) return { kind: "single_match", orderId: single[0].orderId, reason: `Invoice ${single[0].orderId} alone matches ${fmtFiat(payment.amountMinor, cur)} within ${fmtFiat(band, cur)}; no split is needed.` };
  if (!payment.anchorOrderId) return { kind: "none", reason: "The payment names no invoice, so there is no reference prefix to search by." };
  const prefix = referencePrefix(payment.anchorOrderId);
  if (!prefix) return { kind: "none", reason: `Order ${payment.anchorOrderId} has no reference prefix to search by.` };
  const candidates = open
    .filter((i) => referencePrefix(i.orderId) === prefix && inWindow(i.issuedAt, payment.at))
    .sort((a, b) => (a.orderId === payment.anchorOrderId ? -1 : b.orderId === payment.anchorOrderId ? 1 : 0) || a.issuedAt.localeCompare(b.issuedAt) || a.orderId.localeCompare(b.orderId))
    .slice(0, MAX_SPLIT_INVOICES);
  const n = candidates.length;
  let best: { mask: number; diff: bigint; size: number } | null = null;
  for (let mask = 1; mask < 1 << n; mask++) {
    let size = 0; let total = 0n;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) { size++; total += candidates[i].remainingMinor; }
    if (size < 2) continue;
    const diff = abs(payment.amountMinor - total);
    if (diff > band) continue;
    // closest total first, then fewest invoices, then the earliest set (lowest mask = earliest candidates)
    if (!best || diff < best.diff || (diff === best.diff && size < best.size)) best = { mask, diff, size };
  }
  if (!best) return { kind: "none", reason: `No set of the ${n} open ${prefix} invoice(s) in the window totals ${fmtFiat(payment.amountMinor, cur)} within ${fmtFiat(band, cur)}.` };
  const chosen = candidates.filter((_, i) => best!.mask & (1 << i));
  const allocations = chosen.map((i) => ({ orderId: i.orderId, amountMinor: i.remainingMinor }));
  const totalMinor = sum(allocations.map((a) => a.amountMinor));
  const suggestion: SplitSuggestion = {
    ruleId: SPLIT_RULE, paymentId: payment.paymentId, currency: cur, allocations, totalMinor, differenceMinor: payment.amountMinor - totalMinor,
    bandMinor: band, candidatesSearched: n, explanation: "",
  };
  suggestion.explanation = explainAllocations({ paymentId: payment.paymentId, paymentAmountMinor: payment.amountMinor, currency: cur, ruleId: SPLIT_RULE, allocations, bandMinor: band });
  return { kind: "suggestion", suggestion };
}

/** Plain-English explanation: every invoice covered, the total against the payment, and the rule that fired. */
export function explainAllocations(a: { paymentId: string; paymentAmountMinor: bigint; currency: FiatCurrency; ruleId: AllocationRuleId; allocations: readonly { orderId: string; amountMinor: bigint }[]; bandMinor: bigint }): string {
  const cur = a.currency;
  const total = sum(a.allocations.map((x) => x.amountMinor));
  const list = a.allocations.map((x) => `${x.orderId} (${fmtFiat(x.amountMinor, cur)})`).join(", ");
  const diff = a.paymentAmountMinor - total;
  const diffText = diff === 0n ? "exactly" : `with a difference of ${fmtFiat(abs(diff), cur)} (${diff > 0n ? "payment larger" : "invoices larger"}; tolerance ${fmtFiat(a.bandMinor, cur)})`;
  const how = a.ruleId === SPLIT_RULE
    ? `Rule ${SPLIT_RULE}: no single open invoice matched, so open invoices with the same reference prefix inside the date window were searched for a set whose total equals the payment within tolerance.`
    : `Rule ${MANUAL_RULE}: allocated by a person.`;
  return `Payment ${a.paymentId} (${fmtFiat(a.paymentAmountMinor, cur)}) covers ${a.allocations.length} invoice${a.allocations.length === 1 ? "" : "s"}: ${list}. Total ${fmtFiat(total, cur)} matches the payment ${diffText}. ${how}`;
}

export type AllocationDifferenceType = "partial_remainder" | "over_allocated";
export interface InvoicePaidState {
  amountMinor: bigint;
  paidMinor: bigint;
  /** amount − paid; negative when over-allocated. */
  remainingMinor: bigint;
  bandMinor: bigint;
  status: "open" | "part_paid" | "paid" | "over_allocated";
  difference: { type: AllocationDifferenceType; amountMinor: bigint; reason: string } | null;
}

/** Several payments to one invoice: sum its approved allocations; paid when they reach its amount within tolerance. */
export function invoicePaidState(amountMinor: bigint, currency: FiatCurrency, approvedAllocationsMinor: readonly bigint[], policy: TolerancePolicy): InvoicePaidState {
  const paid = sum(approvedAllocationsMinor);
  const remaining = amountMinor - paid;
  const band = toleranceBand(amountMinor, policy);
  const base = { amountMinor, paidMinor: paid, remainingMinor: remaining, bandMinor: band };
  if (paid === 0n) return { ...base, status: "open", difference: null };
  if (abs(remaining) <= band) return { ...base, status: "paid", difference: null };
  if (remaining > 0n) {
    return { ...base, status: "part_paid", difference: { type: "partial_remainder", amountMinor: remaining, reason: `Payments cover ${fmtFiat(paid, currency)} of ${fmtFiat(amountMinor, currency)}; ${fmtFiat(remaining, currency)} remains open, beyond the ${fmtFiat(band, currency)} tolerance.` } };
  }
  return { ...base, status: "over_allocated", difference: { type: "over_allocated", amountMinor: -remaining, reason: `Payments allocate ${fmtFiat(paid, currency)} to an invoice of ${fmtFiat(amountMinor, currency)}: ${fmtFiat(-remaining, currency)} over, beyond the ${fmtFiat(band, currency)} tolerance.` } };
}

export interface AllocationProblem { code: "OVER_ALLOCATED_PAYMENT" | "OVER_ALLOCATED_INVOICE" | "CURRENCY_MISMATCH" | "DUPLICATE_INVOICE" | "NOT_POSITIVE"; message: string }

/**
 * Refuse a set of allocations for one payment that over-allocates. `otherApprovedByInvoice` is what OTHER payments
 * already have approved on each invoice (this payment's own allocations are replaced by the new set).
 */
export function checkAllocations(
  payment: { paymentId: string; amountMinor: bigint; currency: FiatCurrency },
  allocations: readonly { orderId: string; amountMinor: bigint }[],
  invoices: ReadonlyMap<string, { amountMinor: bigint; currency: string }>,
  otherApprovedByInvoice: ReadonlyMap<string, bigint>,
  policy: TolerancePolicy,
): AllocationProblem[] {
  const out: AllocationProblem[] = [];
  const cur = payment.currency;
  const seen = new Set<string>();
  for (const a of allocations) {
    if (a.amountMinor <= 0n) out.push({ code: "NOT_POSITIVE", message: `The allocation to ${a.orderId} must be more than zero.` });
    if (seen.has(a.orderId)) out.push({ code: "DUPLICATE_INVOICE", message: `Invoice ${a.orderId} is listed twice; change its amount instead.` });
    seen.add(a.orderId);
    const inv = invoices.get(a.orderId);
    if (!inv) continue;
    if (inv.currency !== cur) { out.push({ code: "CURRENCY_MISMATCH", message: `Invoice ${a.orderId} is in ${inv.currency}; the payment is in ${cur}. Amounts are never converted.` }); continue; }
    const total = (otherApprovedByInvoice.get(a.orderId) ?? 0n) + a.amountMinor;
    const band = toleranceBand(inv.amountMinor, policy);
    if (total - inv.amountMinor > band) {
      out.push({ code: "OVER_ALLOCATED_INVOICE", message: `Invoice ${a.orderId} (${fmtFiat(inv.amountMinor, cur)}) would receive ${fmtFiat(total, cur)}: ${fmtFiat(total - inv.amountMinor, cur)} over, beyond the ${fmtFiat(band, cur)} tolerance.` });
    }
  }
  const total = sum(allocations.map((a) => a.amountMinor));
  const band = toleranceBand(payment.amountMinor, policy);
  if (total - payment.amountMinor > band) {
    out.push({ code: "OVER_ALLOCATED_PAYMENT", message: `Allocations total ${fmtFiat(total, cur)} but payment ${payment.paymentId} is ${fmtFiat(payment.amountMinor, cur)}: ${fmtFiat(total - payment.amountMinor, cur)} over, beyond the ${fmtFiat(band, cur)} tolerance.` });
  }
  return out;
}

/** What a payment still has unallocated after a set (positive) and whether that is outside tolerance. */
export function paymentRemainder(paymentAmountMinor: bigint, currency: FiatCurrency, allocatedMinor: readonly bigint[], policy: TolerancePolicy) {
  const allocated = sum(allocatedMinor);
  const remaining = paymentAmountMinor - allocated;
  const band = toleranceBand(paymentAmountMinor, policy);
  const difference: { type: AllocationDifferenceType; amountMinor: bigint; reason: string } | null = allocated === 0n || abs(remaining) <= band ? null
    : remaining > 0n
      ? { type: "partial_remainder", amountMinor: remaining, reason: `${fmtFiat(remaining, currency)} of the payment is not allocated to any invoice, beyond the ${fmtFiat(band, currency)} tolerance.` }
      : { type: "over_allocated", amountMinor: -remaining, reason: `Allocations exceed the payment by ${fmtFiat(-remaining, currency)}, beyond the ${fmtFiat(band, currency)} tolerance.` };
  return { allocatedMinor: allocated, remainingMinor: remaining, bandMinor: band, difference };
}
