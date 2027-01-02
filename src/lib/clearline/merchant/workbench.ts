/**
 * v4 M3b (mockup 04-reconciliation-dark): the Reconciliation workbench's pure rules. Payments no closed match explains
 * on one side, open invoices on the other, and for each payment the best candidate with its band and reasons.
 *
 * SUGGEST AND COMPARE ONLY. Nothing here closes a payment: a pick becomes a draft allocation that a different person
 * approves (src/server/allocations.ts). Candidates come from rankCandidates (rank.ts), so the band is High / Medium /
 * Low, never a percentage (its weights are not calibrated on labelled data). Amounts are exact bigints in minor units.
 */
import { invoicePaidState, paymentRemainder, toleranceBand, type TolerancePolicy } from "./allocations";
import { fmtFiat } from "./amounts";
import { FIAT_DECIMALS, normAddress } from "./config";
import { rankCandidates, type FieldEvidence, type MatchBandLevel } from "./rank";
import type { FiatCurrency, NetworkId } from "./types";

export interface WbPayment {
  key: string; entityId: string | null; network: string; txHash: string; at: string; from: string;
  /** B206: the customer this sender has paid before, from closed matches only; null when unknown or when it paid more than one customer. */
  counterparty?: string | null;
  symbol: string; decimals: number; baseUnits: string; finalised: boolean;
  /** The order the receiving address (or the provider's record) names, when there is one. */
  claimOrderId: string | null;
  /** What can be allocated: the provider payment this transfer belongs to, or the transfer's own ID when no provider record claims it. */
  paymentId: string | null;
  /** The value to compare, in `currency`: what the provider credited, or a receipt at a recorded rate. Null when neither is known (never derived from a peg). */
  creditedMinor: string | null; currency: string | null;
  /** No provider record claims it: it can be matched on its own, at a recorded rate or one a person states (v4 P3). */
  receipt?: boolean;
  exceptionId: string | null;
  /** An allocation of this payment is drafted or waits for a second person. */
  proposal: "draft" | "awaiting_approval" | null;
}
export interface WbInvoice {
  orderId: string; entityId: string; currency: string; issuedAt: string; network: string | null;
  /** Fiat amount still open after approved allocations; null for a token-priced invoice (compared by its own rule). */
  openMinor: string | null; amountMinor: string | null;
  /** B205: the customer and due date (YYYY-MM-DD) as the Invoices screen shows them (accounting system first, then the orders file); null when unknown. */
  customer: string | null; dueOn: string | null;
  /** B208: where the invoice was read from and when (ISO); absent when no file brought it in (e.g. sample data). */
  source?: { kind: InvoiceSourceKind; at: string } | null;
  /** B211: how many approved payments already pay part of this invoice (0 or absent: none). */
  paidParts?: number;
}

/**
 * B208 (mockup 04 "from Xero · synced 1 min ago"): where an open invoice came from, from the upload that brought it in.
 * A read-only pull (ledger.ts) is stored as a ledger-invoices upload under a name only the pull writes; any other
 * accounting file is "an accounting export", an orders file "an invoice file". Never guessed from the entity's settings.
 */
export type InvoiceSourceKind = "xero" | "quickbooks" | "ledger_file" | "invoice_file";
const PULL_NAME = /^(Xero demo company|QuickBooks sandbox) invoices \d{4}-\d{2}-\d{2}\.csv$/;
export function invoiceSourceKind(u: { fileType: string; originalName: string }): InvoiceSourceKind | null {
  if (u.fileType === "ledger_invoices") {
    const m = PULL_NAME.exec(u.originalName);
    return m ? (m[1].startsWith("Xero") ? "xero" : "quickbooks") : "ledger_file";
  }
  return u.fileType === "orders_invoices" ? "invoice_file" : null;
}
const SOURCE_WORDS: Record<InvoiceSourceKind, [string, string]> = {
  xero: ["from Xero", "synced"], quickbooks: ["from QuickBooks", "synced"],
  ledger_file: ["from an accounting export", "uploaded"], invoice_file: ["from an invoice file", "uploaded"],
};
export function ago(at: string, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}
/** One line for the Open invoices header: the one source and its newest read, or how many sources; null when none is known. */
export function invoiceSourceNote(invoices: readonly Pick<WbInvoice, "source">[], now: Date): string | null {
  const known = invoices.flatMap((i) => (i.source ? [i.source] : []));
  if (!known.length) return null;
  const newest = known.reduce((a, b) => (b.at > a.at ? b : a)).at;
  const kinds = [...new Set(known.map((s) => s.kind))];
  if (kinds.length > 1) return `from ${kinds.length} sources · newest ${ago(newest, now)}`;
  const [from, verb] = SOURCE_WORDS[kinds[0]];
  return `${from} · ${verb} ${ago(newest, now)}`;
}
/** A transfer a closed match uses, with the customer of the invoice it settled (null when the invoice names none). */
export interface PaidBefore { entityId: string; network: string; from: string; customer: string | null }
const senderKey = (entityId: string, network: string, from: string) => `${entityId}|${network}|${normAddress(network, from)}`;

/**
 * B206 (mockup 04 "Counterparty"): a sender's name is the customer it has already paid, read only from closed matches in
 * the same entity. A sender seen paying two customers, or an invoice with no customer, gives no name: the workbench then
 * says "Unknown" with the address, never a guess.
 */
export function senderNames(paid: readonly PaidBefore[]): (p: { entityId: string | null; network: string; from: string }) => string | null {
  const seen = new Map<string, Set<string | null>>();
  for (const x of paid) { const k = senderKey(x.entityId, x.network, x.from); seen.set(k, (seen.get(k) ?? new Set()).add(x.customer?.trim() || null)); }
  return (p) => {
    if (!p.entityId) return null;
    const names = seen.get(senderKey(p.entityId, p.network, p.from));
    if (!names || names.size !== 1) return null;
    return [...names][0];
  };
}

/**
 * B207 (mockup 04 "Counterparty ▾", "Customer ▾", "Due ▾"): the filters above the two workbench lists. Options come only
 * from the rows on screen, so no filter can offer a name that has no row; "Unknown sender" keeps the unnamed payments.
 */
export const UNKNOWN_SENDER = "\u0000unknown";
export const NO_CUSTOMER = "\u0000none";
const byName = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
export function counterpartyOptions(payments: readonly Pick<WbPayment, "counterparty">[]): { value: string; label: string }[] {
  const names = [...new Set(payments.flatMap((x) => (x.counterparty ? [x.counterparty] : [])))].sort(byName);
  const out = names.map((n) => ({ value: n, label: n }));
  if (payments.some((x) => !x.counterparty)) out.push({ value: UNKNOWN_SENDER, label: "Unknown sender" });
  return out;
}
export const fitsCounterparty = (want: string, x: Pick<WbPayment, "counterparty">) => !want || (want === UNKNOWN_SENDER ? !x.counterparty : x.counterparty === want);
export function customerOptions(invoices: readonly Pick<WbInvoice, "customer">[]): { value: string; label: string }[] {
  const names = [...new Set(invoices.flatMap((x) => (x.customer ? [x.customer] : [])))].sort(byName);
  const out = names.map((n) => ({ value: n, label: n }));
  if (invoices.some((x) => !x.customer)) out.push({ value: NO_CUSTOMER, label: "No customer named" });
  return out;
}
export const fitsCustomer = (want: string, x: Pick<WbInvoice, "customer">) => !want || (want === NO_CUSTOMER ? !x.customer : x.customer === want);
export type DueFilter = "" | "overdue" | "week" | "later" | "none";
export const DUE_FILTERS: { value: DueFilter; label: string }[] = [
  { value: "overdue", label: "Past due" }, { value: "week", label: "Due in the next 7 days" }, { value: "later", label: "Due later" }, { value: "none", label: "No due date" },
];
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Past due = due before today; the next 7 days = due today up to 7 days on; later = after that. */
export function fitsDue(want: DueFilter, dueOn: string | null, today: string): boolean {
  if (!want) return true;
  if (!dueOn) return want === "none";
  if (want === "overdue") return dueOn < today;
  if (want === "week") return dueOn >= today && dueOn <= addDays(today, 7);
  if (want === "later") return dueOn > addDays(today, 7);
  return false;
}

export type WbPolicies = Record<string, TolerancePolicy | undefined>;
/** A policy as it crosses to the browser (the absolute band as text). */
export type WbPolicyWire = Record<string, { bps: number; absMinor: string; combine: "larger" | "smaller" }>;
export const policiesFromWire = (w: WbPolicyWire): WbPolicies => Object.fromEntries(Object.entries(w).map(([k, p]) => [k, { tolerancePct: p.bps, toleranceAbsMinor: BigInt(p.absMinor), toleranceCombine: p.combine }]));

export type WbType = "one_to_one" | "underpaid" | "overpaid";
export const WB_TYPE_LABEL: Record<WbType, string> = { one_to_one: "1 : 1", underpaid: "Underpaid", overpaid: "Overpaid" };
export interface WbSuggestion {
  key: string; orderId: string; type: WbType; differenceMinor: string; currency: string; band: MatchBandLevel; closeCall: boolean; reason: string;
  /**
   * B305 (mockup 04 Reason "Sender wallet on file · memo … · half of invoice amount"): the same evidence as `reason` in a
   * few words joined by " · ", for the Reason cell. `reason` stays the full sentence (CSV, hover, screen readers).
   */
  short: string;
  /**
   * B210: which rule put it here, as mockup 04's "deterministic rules first, then tolerance rules": "reference" when the
   * payment went to the address issued for this invoice and the amount is within tolerance; "tolerance" when only the
   * amount (within tolerance) and the other evidence point to it; "review" for a difference outside tolerance or a close call.
   */
  rule: WbRule;
  /**
   * B211 (mockup 04 "Partial 1 of 2"): set only when the invoice already has approved payments on it, so this one is a
   * further part. n = this payment's place; final = it pays the rest within tolerance. Never inferred for a first payment
   * (a first short payment cannot be told from an underpayment, so it stays "Underpaid"), never from a memo.
   */
  part?: WbPart | null;
}
export interface WbPart { n: number; final: boolean }
/** "Partial 2 of 2" when this part pays the rest; "Partial 2" while some is still open after it. */
export const partLabel = (x: WbPart) => (x.final ? `Partial ${x.n} of ${x.n}` : `Partial ${x.n}`);
/** The tag the Type column shows: the part when there is one, else the type. */
export const suggestionTypeLabel = (x: Pick<WbSuggestion, "type" | "part">) => (x.part ? partLabel(x.part) : WB_TYPE_LABEL[x.type]);
function partOf(i: Pick<WbInvoice, "paidParts">, type: WbType): WbPart | null {
  const k = i.paidParts ?? 0;
  if (k < 1 || type === "overpaid") return null;
  return { n: k + 1, final: type === "one_to_one" };
}
const earlier = (k: number) => (k === 1 ? "1 earlier payment" : `${k} earlier payments`);
function partWords(orderId: string, part: WbPart, diff: bigint, cur: FiatCurrency): string {
  return part.final ? `Pays the rest of ${orderId} after ${earlier(part.n - 1)}.`
    : `Part ${part.n} of ${orderId} after ${earlier(part.n - 1)}; ${fmtFiat(-diff, cur)} stays open.`;
}
/** B305: a few words per piece of evidence; nothing a full sentence does not say. B393: what speaks against the match
 * comes first (after a part's own words), so when a desktop row cuts the words with "…" to stay on one line, only
 * agreeing evidence is lost from view, never the reason a person must review it. */
const SHORT_FIELD: Record<FieldEvidence["field"], Partial<Record<FieldEvidence["outcome"], string>>> = {
  reference: { agree: "paid to its invoice address", disagree: "other reference" },
  wallet: { agree: "sender wallet on file", disagree: "wallet of another customer" },
  amount: { agree: "within tolerance", near: "outside tolerance", disagree: "amount far off" },
  date: { agree: "in date window", disagree: "outside date window" },
  network: { agree: "network as asked", disagree: "other network" },
};
function shortWords(fields: readonly FieldEvidence[], part: WbPart | null, diff: bigint, cur: FiatCurrency): string {
  const agree = fields.filter((f) => f.outcome === "agree"), against = fields.filter((f) => f.outcome === "disagree" || f.outcome === "near");
  const bits = [...(part ? [part.final ? "pays the rest" : `${fmtFiat(-diff, cur)} stays open`] : []), ...[...against, ...agree].map((f) => SHORT_FIELD[f.field][f.outcome]).filter((x): x is string => !!x)];
  const text = bits.join(" · ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}
export type WbRule = "reference" | "tolerance" | "review";
/** B210: the order the list is read in; also the words of the Suggested matches header. */
export const WB_RULE_ORDER: Record<WbRule, number> = { reference: 0, tolerance: 1, review: 2 };
export const WB_SUGGESTION_ORDER_TEXT = "exact references first, then amounts within your tolerance, then the rest to review";

const abs = (n: bigint) => (n < 0n ? -n : n);
const typeOf = (diff: bigint, band: bigint): WbType => (abs(diff) <= band ? "one_to_one" : diff < 0n ? "underpaid" : "overpaid");

/** An invoice's open amount after approved allocations, or null when they already pay it within tolerance. */
export function openAmount(amountMinor: bigint, currency: FiatCurrency, approved: readonly bigint[], policy: TolerancePolicy): bigint | null {
  const st = invoicePaidState(amountMinor, currency, approved, policy);
  return st.status === "paid" || st.status === "over_allocated" ? null : st.remainingMinor;
}
/** True when a payment's approved allocations use it up within tolerance: it is no longer unmatched. */
export function fullyAllocated(creditedMinor: bigint, currency: FiatCurrency, approved: readonly bigint[], policy: TolerancePolicy): boolean {
  return approved.length > 0 && paymentRemainder(creditedMinor, currency, approved, policy).difference === null;
}

/**
 * The best candidate for each payment with a known credited amount, among its own entity's open invoices in the same
 * currency. A Low candidate is not worth a person's time and is left out; a close call says so and names both.
 */
export function suggestMatches(payments: readonly WbPayment[], invoices: readonly WbInvoice[], policies: WbPolicies): WbSuggestion[] {
  const out: WbSuggestion[] = [];
  for (const p of payments) {
    const policy = p.entityId ? policies[p.entityId] : undefined;
    if (!policy || p.creditedMinor === null || !p.currency || !p.paymentId || p.proposal) continue;
    const amount = BigInt(p.creditedMinor);
    const band = toleranceBand(amount, policy);
    const pool = invoices.filter((i) => i.entityId === p.entityId && i.currency === p.currency && i.openMinor !== null);
    const r = rankCandidates({ amountMinor: amount, network: p.network as NetworkId, from: p.from, at: p.at, ...(p.claimOrderId ? { reference: p.claimOrderId } : {}) },
      pool.map((i) => ({ orderId: i.orderId, customerId: "", openMinor: BigInt(i.openMinor!), issuedAt: i.issuedAt, reference: i.orderId, ...(i.network ? { expectedNetwork: i.network as NetworkId } : {}) })), new Map(), band, 2);
    const top = r.candidates[0];
    if (!top || top.band === "Low") continue;
    const chosen = pool.find((i) => i.orderId === top.orderId)!;
    const diff = amount - BigInt(chosen.openMinor!);
    const against = top.fields.filter((f) => f.outcome === "disagree" || f.outcome === "near").map((f) => f.reason);
    const why = top.fields.filter((f) => f.outcome === "agree").map((f) => (f.field === "reference" ? `Paid to the address issued for ${top.orderId}.` : f.reason));
    const type = typeOf(diff, band);
    const part = partOf(chosen, type);
    const byReference = top.fields.some((f) => f.field === "reference" && f.outcome === "agree");
    const rule: WbRule = r.closeCall || type !== "one_to_one" ? "review" : byReference ? "reference" : "tolerance";
    out.push({
      key: p.key, orderId: top.orderId, type, differenceMinor: diff.toString(), currency: p.currency, band: top.band, closeCall: r.closeCall,
      reason: r.closeCall ? r.sentence : [...(part ? [partWords(top.orderId, part, diff, p.currency as FiatCurrency)] : []), ...why, ...against].join(" "),
      short: r.closeCall ? `Too close to call · ${r.candidates[1]?.orderId ? `${top.orderId} or ${r.candidates[1].orderId}` : "two invoices fit"}` : shortWords(top.fields, part, diff, p.currency as FiatCurrency),
      rule, part,
    });
  }
  const rank = { High: 0, Medium: 1, Low: 2 } as const;
  return out.sort((a, b) => WB_RULE_ORDER[a.rule] - WB_RULE_ORDER[b.rule] || rank[a.band] - rank[b.band] || (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0));
}

export type WbComparison =
  | { ok: false; reason: string; href?: string }
  | { ok: true; currency: string; paidMinor: string; openMinor: string; differenceMinor: string; type: WbType; note: string; short: string; href: string };

const proposalHref = (paymentId: string, picked: readonly WbInvoice[]) =>
  `/control/merchant/allocations/${encodeURIComponent(paymentId)}?${new URLSearchParams(picked.map((i) => ["invoice", i.orderId])).toString()}`;

/**
 * B209 (mockup 04 "Provider fee … + write-off … Creates a balanced journal draft"): inside the tolerance the bar says
 * what the approved match does with the difference, in the words the allocation rules use (an invoice paid within
 * tolerance counts as paid, allocations.ts invoicePaidState). No write-off is recorded by a match, so the bar never
 * says one is; the mockup's provider fee is not part of a workbench comparison (the value is what the provider credited).
 */
function withinWords(diff: bigint, band: bigint, cur: FiatCurrency): string {
  const tol = `within your tolerance of ${fmtFiat(band, cur)}`;
  return diff < 0n ? `Short ${fmtFiat(-diff, cur)}, ${tol}: the invoice counts as paid.`
    : `Over ${fmtFiat(diff, cur)}, ${tol}: the invoice counts as paid and ${fmtFiat(diff, cur)} is owed to the customer.`;
}
/**
 * Only a payment no provider record claims gets its own journal entry from the match (receipt-journal.ts), and only in
 * the entity's own currency; its lines are said here as proposeReceiptJournal books them (wallet, receivable, and the
 * extra to Customer overpayments). Provider payments are booked from the provider's record, so nothing is said.
 */
function journalWords(p: WbPayment, cur: FiatCurrency, functionalCurrency: string | null, paid: bigint, diff: bigint): string {
  if (!p.receipt || !functionalCurrency || functionalCurrency !== cur) return "";
  return diff > 0n
    ? ` Creates a balanced journal draft: ${fmtFiat(paid, cur)} to the wallet, ${fmtFiat(paid - diff, cur)} off receivables, ${fmtFiat(diff, cur)} to Customer overpayments.`
    : ` Creates a balanced journal draft: ${fmtFiat(paid, cur)} to the wallet and off receivables.`;
}

/** The selection bar: one payment against one or more invoices. Says why when the two cannot be compared or proposed. */
export function compareSelection(p: WbPayment | undefined, picked: readonly WbInvoice[], policies: WbPolicies, functionalCurrency: string | null = null): WbComparison {
  if (!p && !picked.length) return { ok: false, reason: "Pick a payment and one or more invoices to compare them." };
  if (!p) return { ok: false, reason: "Now pick the payment that paid this." };
  if (!p.paymentId) return { ok: false, reason: !p.finalised ? "The chain does not show this transfer as final yet. It can be matched once it is." : "This transfer is not tied to one provider payment, so it cannot be matched here. Work it from its exception." };
  if (p.proposal) return { ok: false, reason: p.proposal === "draft" ? "A match for this payment is already drafted. Open it to change or submit it." : "A match for this payment is waiting for a second person." };
  if ((p.creditedMinor === null || !p.currency) && !p.receipt) return { ok: false, reason: "The provider's record states no credited amount, so there is nothing to compare with an invoice." };
  if (!picked.length) return { ok: false, reason: "Now pick the invoice or invoices this payment settles." };
  if (picked.some((i) => i.openMinor === null)) return { ok: false, reason: "An invoice priced in a token closes only on its exact token amount, not here." };
  if (picked.some((i) => i.entityId !== p.entityId)) return { ok: false, reason: "The payment and the invoice belong to different entities." };
  const href = proposalHref(p.paymentId, picked);
  if (p.receipt && picked.every((i) => i.currency === picked[0].currency) && (p.creditedMinor === null || p.currency !== picked[0].currency)) {
    return { ok: false, reason: `No ${p.symbol}/${picked[0].currency} rate is recorded for this payment, so there is no difference to show. Propose the match and state the rate you use; the approver sees it.`, href };
  }
  if (p.creditedMinor === null || !p.currency) return { ok: false, reason: "Pick invoices in one currency." };
  if (picked.some((i) => i.currency !== p.currency)) return { ok: false, reason: `The payment ${p.receipt ? "is valued" : "was credited"} in ${p.currency}. Pick invoices in ${p.currency}.` };
  const policy = p.entityId ? policies[p.entityId] : undefined;
  if (!policy) return { ok: false, reason: "This entity has no matching policy yet." };
  const cur = p.currency as FiatCurrency;
  const paid = BigInt(p.creditedMinor), open = picked.reduce((a, i) => a + BigInt(i.openMinor!), 0n);
  const diff = paid - open, band = toleranceBand(paid, policy), type = typeOf(diff, band);
  const part = picked.length === 1 ? partOf(picked[0], type) : null;
  const lead = part ? `${partLabel(part)}: ${partWords(picked[0].orderId, part, diff, cur)} ` : "";
  const journal = diff === 0n || type === "one_to_one" ? journalWords(p, cur, functionalCurrency, paid, diff) : "";
  const main = lead + (diff === 0n ? "The amounts are equal."
    : type === "one_to_one" ? withinWords(diff, band, cur)
      : type === "underpaid" ? `Outside your tolerance of ${fmtFiat(band, cur)}: ${fmtFiat(-diff, cur)} stays open.`
        : `Outside your tolerance of ${fmtFiat(band, cur)}: ${fmtFiat(diff, cur)} of the payment is not matched.`);
  // B342 (mockup 04: "… Creates a balanced journal draft." in two lines): the bar shows `short`, every amount that
  // decides the match kept; the journal's line amounts are in `note` (hover and screen readers) and on the proposal
  const note = main + journal, short = main + (journal ? " Creates a balanced journal draft." : "");
  return {
    ok: true, currency: cur, paidMinor: paid.toString(), openMinor: open.toString(), differenceMinor: diff.toString(), type, note, short,
    href,
  };
}

/**
 * The amounts a proposal starts from: the payment is laid over the picked invoices in order, each up to its open
 * amount, never more than the payment. A person can change every line before saving.
 */
export function spreadPayment(paidMinor: bigint, picked: readonly { orderId: string; openMinor: bigint }[]): { orderId: string; amountMinor: bigint }[] {
  let left = paidMinor;
  return picked.flatMap((i) => {
    const take = i.openMinor < left ? i.openMinor : left;
    if (take <= 0n) return [];
    left -= take;
    return [{ orderId: i.orderId, amountMinor: take }];
  });
}

/** "0.1%" from 10 bps: exact, trailing zeros dropped (0 bps → "0%"). */
export function bpsAsPercent(bps: number): string {
  const whole = Math.trunc(bps / 100), frac = String(Math.abs(bps % 100)).padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

/**
 * v4 M3b (mockup 04-reconciliation-dark, "Tolerance: ±2.50 USD or 0.1%"): the tolerance the workbench compares with, in
 * the header. One entity shown (or every entity with the same policy): its band in the entity's currency; "the larger"
 * is the mockup's wording, "the smaller" says so. Entities with different policies: "set per entity". No policy: null.
 */
export function toleranceSummary(policies: WbPolicyWire, entities: readonly { id: string; currency: string }[], entityId: string | null): string | null {
  const shown = entities.filter((e) => (entityId ? e.id === entityId : true) && policies[e.id]);
  if (!shown.length) return null;
  const say = (e: { id: string; currency: string }) => {
    const p = policies[e.id], d = FIAT_DECIMALS[e.currency as FiatCurrency] ?? 2, minor = BigInt(p.absMinor), unit = 10n ** BigInt(d);
    const abs = `${minor / unit}${d ? `.${String(minor % unit).padStart(d, "0")}` : ""}`;
    return `±${abs} ${e.currency} or ${bpsAsPercent(p.bps)}${p.combine === "smaller" ? ", whichever is smaller" : ""}`;
  };
  const texts = new Set(shown.map(say));
  return texts.size === 1 ? [...texts][0] : "set per entity";
}

/**
 * B212 (mockup 04 selection bar "INV-20481 · 2,500.00 USD"): the one picked invoice whose open amount is known, so the bar
 * shows that amount beside its number. Several invoices, or one priced in a token, keep the number list and the open total.
 */
export function soleOpenInvoice<T extends Pick<WbInvoice, "openMinor">>(picked: readonly T[]): (T & { openMinor: string }) | null {
  return picked.length === 1 && picked[0].openMinor !== null ? (picked[0] as T & { openMinor: string }) : null;
}

const BAND_ORDER: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
/**
 * B287 (mockup 04 "Suggested 0.82 · 0.74"): the suggestion each open invoice shows in its Suggested column, before any
 * payment is picked too. For the picked payment's own invoice it is that payment's suggestion; otherwise the strongest
 * one naming the invoice: a rule that settles it (reference, then tolerance) before one to review, then High before
 * Medium before Low, a close call last, then the list's own order. Only reads the suggestions; nothing is matched.
 */
export function invoiceSuggestions<T extends Pick<WbSuggestion, "key" | "orderId" | "rule" | "band" | "closeCall">>(suggestions: readonly T[], pickedKey: string | null): Map<string, T> {
  const rank = (x: T) => [x.key === pickedKey ? 0 : 1, x.closeCall ? 1 : 0, WB_RULE_ORDER[x.rule], BAND_ORDER[x.band] ?? 3];
  const out = new Map<string, T>();
  for (const x of suggestions) {
    const had = out.get(x.orderId);
    if (!had) { out.set(x.orderId, x); continue; }
    const a = rank(x), b = rank(had);
    const i = a.findIndex((v, k) => v !== b[k]);
    if (i >= 0 && a[i] < b[i]) out.set(x.orderId, x);
  }
  return out;
}
