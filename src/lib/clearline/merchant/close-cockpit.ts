/**
 * Close cockpit model (master prompt v3 §10 screen 2): "Can I close this month?" from the stored decisions and the
 * open exceptions. Pure and deterministic: the server loads the rows, this file only counts. Every count is a whole
 * number of invoices; values are exact minor units (bigint), never floating point.
 *
 * One invoice falls in exactly one bucket, first match wins:
 *   1. approved by a person: a person closed it (an approved write-off, or an exception resolved through an approved resolution)
 *   2. missing data: the engine could not decide because data is missing (chain data unavailable, the issuer freeze
 *      check could not be read, not final yet) or its open balance needs a recorded rate
 *   3. open: an open exception names it, or the engine suggested it for review or raised an exception
 *   4. matched by the system: `matched` or `matched_with_difference` with no open exception
 * An open exception that names no invoice of the month (an unidentified receipt, a chain reorganisation) is counted as
 * one more open item: money arrived that nothing explains yet, so the month cannot read "ready".
 * The auto-match rate is matched-by-system over the invoices only (n = invoices), so it is never inflated by them.
 */
import type { CompletenessInput } from "@/components/ui/completeness";
import type { RuleId } from "./rules";
import { DUPLICATE_PAYMENT_TYPE, OVERPAYMENT_RULES } from "./duplicate-payment";

export interface CockpitRecord {
  orderId: string;
  decision: "matched" | "matched_with_difference" | "suggested_for_review" | "exception";
  ruleId: string;
  /** Amount still to explain, entity minor units: the open balance, or the overpayment on an over-credited invoice; null when it needs a recorded rate. */
  openBalanceMinor: string | null;
  closedByPerson: boolean;
  /**
   * B201: the payment's credit in entity minor units, set by the server for every record (null when it needs a recorded
   * rate). A batch-level exception (BATCH_VALUE_TYPES) is valued by it, because the invoice itself is paid (open balance
   * 0): what is still to explain is whether that money reached the bank. Omitted, the open balance is used as before.
   */
  creditedMinor?: string | null;
}
/** `duplicate`: the overpaid invoice was paid twice with identical transfers (duplicate-payment.ts), so its type reads "Duplicate payment". */
export interface CockpitException { id: string; orderId: string | null; ruleId: string | null; ownerRole: string; duplicate?: boolean }
export interface ExceptionGroup { type: string; label: string; count: number; valueMinor: string; valueUnknown: number; owners: string[]; ids: string[]; orderIds: string[] }
export interface CloseCockpit {
  completeness: CompletenessInput;
  autoMatch: { matched: number; n: number; percent: string };
  exceptionsByType: ExceptionGroup[];
  /** invoice ids per bucket, so every number on the page can link to the rows behind it */
  orderIds: { system: string[]; person: string[]; open: string[]; missing: string[] };
}

/** Rules that mean "the data to decide is missing", not "a difference to resolve". */
export const MISSING_DATA_RULES: ReadonlySet<string> = new Set(["M1.chain.unavailable", "M1.identity.issuer_freeze_unknown", "M1.finality.pending"]);

/** Short labels for the exception kinds a finance user sees (the full rule text stays in the evidence drawer). */
const TYPE_LABELS: Partial<Record<RuleId, string>> = {
  "M1.chain.unavailable": "Chain data unavailable",
  "M1.chain.conflicting": "Chain data providers disagree",
  "M1.identity.network_disabled": "Network not enabled",
  "M1.identity.unknown_token": "Unknown token",
  "M1.identity.lookalike_token": "Counterfeit token",
  "M1.identity.wrong_network": "Wrong network",
  "M1.identity.address_poisoning": "Look-alike address",
  "M1.identity.issuer_frozen_deposit": "Frozen deposit address",
  "M1.identity.issuer_frozen_sender": "Frozen sender",
  "M1.identity.issuer_freeze_unknown": "Freeze check could not be read",
  "M1.finality.pending": "Not final yet",
  "M2.reference.unattributed": "Transfer to an unknown address",
  "M2.reference.unidentified_receipt": "Unidentified receipt",
  "M2.reference.no_chain_transfer": "Provider claim with no transfer",
  "M2.reference.provider_ref_mismatch": "Provider reference mismatch",
  "M2.reference.wrong_network": "Wrong network",
  "M2.reference.address_poisoning": "Look-alike address",
  "M3.currency.token_mismatch": "Wrong token",
  "M3.currency.invoice_currency": "Invoice in another currency",
  "M3.direction.outbound": "Outgoing transfer",
  "M3.window.before_quote": "Paid before the quote",
  "M3.window.after_expiry_no_requote": "Late payment",
  "M3.quote.invoice_mismatch": "Quote differs from the invoice",
  "M3.quote.terms_unknown": "Quote terms missing",
  "M3.provider.transfer_ambiguous": "Provider record fits two transfers",
  "M3.provider.no_record": "No provider record",
  "M3.provider.received_mismatch": "Provider amount differs from chain",
  "M3.batch.held_by_provider": "Held by the provider",
  "M4.provider.credit_mismatch": "Provider credit differs",
  "M4.tolerance.underpayment": "Underpaid",
  "M4.tolerance.overpayment": "Overpaid",
  "M4.tolerance.underpayment_beyond_band": "Underpaid beyond policy",
  "M4.tolerance.overpayment_beyond_band": "Overpaid beyond policy",
  "M4.tolerance.unexplained": "Unexplained difference",
  "M4.tolerance.explained_outside_band": "Difference beyond policy",
  "M4.tolerance.writeoff_threshold": "Write-off needs a decision",
  "M4.token_priced.token_mismatch": "Paid in another token",
  "M4.token_priced.amount_difference": "Token amount differs",
  "M4.token_priced.not_exact": "Token payment to check",
  "M4.partial.balance_link_open": "Partly paid",
  "M5.batch.not_tied": "Batch does not tie to the bank",
  "M3.batch.unknown_batch": "Settlement batch missing",
  "M5.batch.currency_mismatch": "Batch currency mismatch",
  "M5.bank.imported_not_verified": "Bank line not verified",
  "M5.grouping.proposed_needs_confirmation": "Settlement batch to confirm",
  "M5.evidence.single_use": "Evidence claimed twice",
};
/**
 * B214: rules that only ever match a payment. No run opens an exception with them, but a closed exception shows the
 * rule its payment matched with afterwards (the queue reads the payment's current decision), so each has a plain name
 * too and no rule id reaches a customer. They are not exception types: not in EXCEPTION_TYPES, never an API filter.
 */
const OUTCOME_LABELS: Partial<Record<RuleId, string>> = {
  "M4.match.no_difference": "Paid exactly",
  "M4.exact.no_quote_terms": "Paid exactly",
  "M4.exact.token_priced": "Paid exactly in the token",
  "M4.tolerance.within_band": "Difference within policy",
  "M4.tolerance.sender_side_fee": "Network fee paid by the sender",
  "M4.tolerance.requote_after_expiry": "Re-quoted after expiry",
  "M4.tolerance.rate_difference": "Rate difference",
  "M5.bridge.timing_prior_batch": "Settled in an earlier batch",
  "M5.bridge.timing_next_batch": "Settled in the next batch",
  "M5.bridge.held_by_provider": "Held by the provider",
  "M5.batch.tied_verified": "Batch ties, bank verified",
  "M5.batch.tied_evidence_separate": "Batch ties, bank line imported",
  "M5.grouping.matched_settlement_unlinked": "Matched, batch totals only",
};
export const REORG_TYPE = "chain.reorg";
/**
 * B201: exception types about the settlement batch, not the invoice. The invoice is paid, so its open balance is 0;
 * the value shown is the payment's credit whose settlement the batch does not yet prove. One payment counts once, so
 * a batch of three payments is valued at their three credits, never at the batch's net three times.
 */
export const BATCH_VALUE_TYPES: ReadonlySet<string> = new Set(["M5.batch.not_tied", "M5.batch.currency_mismatch", "M5.evidence.single_use"]);
/** Every exception type a finance user can see. */
export const EXCEPTION_TYPES: readonly string[] = [...Object.keys(TYPE_LABELS), DUPLICATE_PAYMENT_TYPE, REORG_TYPE];
export const exceptionTypeLabel = (type: string) =>
  type === REORG_TYPE ? "Chain reorganisation" : type === DUPLICATE_PAYMENT_TYPE ? "Duplicate payment" : type === "unknown" ? "Not classified" : TYPE_LABELS[type as RuleId] ?? OUTCOME_LABELS[type as RuleId] ?? type;

/**
 * B236 (mockup 05, LATER B214): the rule that names an exception's type. A closed exception keeps the rule the run raised
 * it under (stored since drizzle/0146), so one matched later still reads "Underpaid", not the rule its payment matched
 * with; an open one, or a closed one from before 0146 (nothing stored), reads its payment's current rule as before.
 */
export function exceptionRule(status: string, storedRuleId: string | null | undefined, currentRuleId: string | null | undefined): string | null {
  return status === "resolved" && storedRuleId ? storedRuleId : currentRuleId ?? null;
}

/**
 * B270: the rule an exception on the queue is shown under. One on an invoice follows exceptionRule; one on a transfer no
 * invoice claims (a look-alike address, a counterfeit token) has no payment decision to read, so its own stored rule is
 * its type, open or closed (before, it read "Not classified").
 */
export function queueRule(e: { status: string; orderId: string | null; exceptionRuleId: string | null }, currentRuleId: string | null | undefined): string | null {
  return e.orderId ? exceptionRule(e.status, e.exceptionRuleId, currentRuleId) : e.exceptionRuleId ?? currentRuleId ?? null;
}

/** An exception's type: the rule of the decision it belongs to, else what its id says (unidentified receipt, reorg). */
export function exceptionType(e: CockpitException): string {
  if (e.id.startsWith("CHAIN-REORG-")) return REORG_TYPE;
  if (e.id.startsWith("EX-UR-")) return "M2.reference.unidentified_receipt";
  if (e.duplicate && e.ruleId && OVERPAYMENT_RULES.has(e.ruleId)) return DUPLICATE_PAYMENT_TYPE;
  return e.ruleId ?? "unknown";
}

export function closeCockpit(records: CockpitRecord[], exceptions: CockpitException[]): CloseCockpit {
  const openEx = new Set(exceptions.map((e) => e.orderId).filter((x): x is string => !!x));
  const ids = { system: [] as string[], person: [] as string[], open: [] as string[], missing: [] as string[] };
  const byOrder = new Map(records.map((r) => [r.orderId, r]));
  for (const r of records) {
    if (r.closedByPerson) ids.person.push(r.orderId);
    else if (MISSING_DATA_RULES.has(r.ruleId) || r.openBalanceMinor === null) ids.missing.push(r.orderId);
    else if (openEx.has(r.orderId) || r.decision === "suggested_for_review" || r.decision === "exception") ids.open.push(r.orderId);
    else ids.system.push(r.orderId);
  }
  // a receipt no invoice claims (unidentified, reorged) is money in that is not explained yet: it blocks the close too
  for (const e of exceptions) if (!e.orderId || !byOrder.has(e.orderId)) ids.open.push(e.id);
  const groups = new Map<string, { ids: string[]; orders: Set<string>; value: bigint; unknown: number; owners: Set<string> }>();
  for (const e of exceptions) {
    const type = exceptionType(e);
    const g = groups.get(type) ?? { ids: [], orders: new Set<string>(), value: 0n, unknown: 0, owners: new Set<string>() };
    g.ids.push(e.id); g.owners.add(e.ownerRole); if (e.orderId && byOrder.has(e.orderId)) g.orders.add(e.orderId);
    const rec = e.orderId ? byOrder.get(e.orderId) : undefined;
    const bal = rec && BATCH_VALUE_TYPES.has(type) && rec.creditedMinor !== undefined ? rec.creditedMinor : rec?.openBalanceMinor;
    // a value is counted only when it is known: an unrated balance or an exception with no invoice is counted apart
    if (bal === undefined || bal === null) g.unknown += 1; else g.value += BigInt(bal);
    groups.set(type, g);
  }
  const exceptionsByType = [...groups.entries()]
    .map(([type, g]) => ({ type, label: exceptionTypeLabel(type), count: g.ids.length, valueMinor: g.value.toString(), valueUnknown: g.unknown, owners: [...g.owners].sort(), ids: g.ids.sort(), orderIds: [...g.orders].sort() }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  const matched = ids.system.length, n = records.length;
  const tenths = n ? Math.floor((matched * 1000) / n) : 0;
  return {
    completeness: { matchedBySystem: ids.system.length, approvedByPerson: ids.person.length, open: ids.open.length, missingData: ids.missing.length },
    autoMatch: { matched, n, percent: n ? `${Math.floor(tenths / 10)}.${tenths % 10}%` : "–" },
    exceptionsByType,
    orderIds: ids,
  };
}

export interface TypeFilterChip { type: string; label: string; count: number; current: boolean }
/**
 * The inbox's "by type" filter: one chip per type present, most first, with the current one marked; an unknown
 * `?type=` keeps no chip current and filters to nothing, so a stale link says "none of this type" instead of everything.
 */
export function typeFilter<R extends { type: string }>(rows: R[], current: string | null): { chips: TypeFilterChip[]; rows: R[] } {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
  const chips = [...counts.entries()].map(([type, count]) => ({ type, label: exceptionTypeLabel(type), count, current: type === current }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  return { chips, rows: current ? rows.filter((r) => r.type === current) : rows };
}

/**
 * B280: the Overview's "Value" cell of one exception type. When no exception of the type has a known value (the demo's
 * look-alike-address dust names no invoice), the cell says so ("–", "no known value") instead of "0.00 +1 unknown";
 * when only some do, the known total and how many are left out, in the month report's words.
 */
export function groupValueCell(g: Pick<ExceptionGroup, "count" | "valueMinor" | "valueUnknown">): { showAmount: boolean; note: string | null } {
  if (g.valueUnknown > 0 && g.valueUnknown >= g.count && BigInt(g.valueMinor) === 0n) return { showAmount: false, note: "no known value" };
  return { showAmount: true, note: g.valueUnknown ? `+ ${g.valueUnknown.toLocaleString("en-US")} without a known value` : null };
}
