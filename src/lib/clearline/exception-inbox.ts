/**
 * Display helpers for the Exceptions inbox (pure, no I/O): the plain-English cause of an exception, open exceptions
 * grouped by cause, and a readable display id. They change nothing the engine decides or stores; the stored id stays
 * the link target and is shown under "Technical detail".
 */

export interface Cause { key: string; label: string; nextStep: string }

const C = (key: string, label: string, nextStep: string): Cause => ({ key, label, nextStep });
const SHORT = C("paid-short", "Customer paid short", "Ask each customer for the balance, or propose a write-off for approval.");
const OVER = C("paid-over", "Customer paid too much", "Agree with each customer whether to refund the excess or keep it as credit.");
const BATCH = C("batch-untied", "Settlement does not match the bank", "Get the settlement report and the bank statement for each batch and find the gap.");
const UNKNOWN_BATCH = C("unknown-batch", "Provider names a settlement we do not have", "Ask the provider for the missing settlement report.");
const HELD = C("held", "Payment held by the provider", "Ask the provider why each payment is held and when it will be settled.");
const AMOUNT = C("amount", "Amount differs with no explanation", "Check the order, the quote and the provider record, then decide by hand.");
const NOT_RECEIVED = C("not-received", "Provider reports a payment we cannot see arrive", "Check the order and the provider record: a provider status is a claim, not proof.");
const SUSPICIOUS = C("suspicious", "Wrong token, network or address", "Do not credit it. Confirm the token and address with the provider and the customer.");
const CHAIN = C("chain", "Blockchain data is unclear", "Check the transaction on a block explorer; Clearline re-reads it on every run.");

const BY_RULE: Record<string, Cause> = {
  "M4.tolerance.underpayment": SHORT, "M4.tolerance.underpayment_beyond_band": SHORT,
  "M4.tolerance.overpayment": OVER, "M4.tolerance.overpayment_beyond_band": OVER,
  "M5.batch.not_tied": BATCH, "M5.batch.currency_mismatch": BATCH,
  "M3.batch.unknown_batch": UNKNOWN_BATCH,
  "M3.batch.held_by_provider": HELD, "M5.bridge.held_by_provider": HELD,
  "M4.tolerance.unexplained": AMOUNT, "M4.provider.credit_mismatch": AMOUNT, "M3.provider.received_mismatch": AMOUNT, "M4.token_priced.amount_difference": AMOUNT,
  "M2.reference.no_chain_transfer": NOT_RECEIVED,
  "M1.chain.unavailable": CHAIN, "M1.chain.conflicting": CHAIN,
};
/** A rule without its own cause falls back to its step's broad area. */
const BY_STEP: Record<string, Cause> = {
  M1: SUSPICIOUS,
  M2: C("untraced", "Payment cannot be traced to an order", "Open each exception for its next step."),
  M3: C("provider-record", "Provider record does not line up", "Open each exception for its next step."),
  M4: C("amount-other", "Amount differs from the invoice", "Open each exception for its next step."),
  M5: C("settlement-other", "Settlement is not confirmed yet", "Open each exception for its next step."),
};
const OTHER = C("other", "Other exceptions", "Open each exception for its next step.");

/** The cause of one exception: from the rule that decided its payment, else (no rule recorded) from its id or reason. */
export function causeOf(e: { id: string; ruleId: string | null; reason: string }): Cause {
  if (e.ruleId) return BY_RULE[e.ruleId] ?? (e.ruleId.includes("address_poisoning") || e.ruleId.includes("wrong_network") ? SUSPICIOUS : BY_STEP[e.ruleId.split(".")[0]] ?? OTHER);
  if (e.id.startsWith("CHAIN-REORG-")) return CHAIN;
  if (/does not tie to the cent/.test(e.reason)) return BATCH;
  return OTHER;
}

export interface InboxItem { id: string; orderId: string | null; ownerRole: string; ownerName: string | null; openedAt: string; nextStep: string; ruleId: string | null; reason: string }
export interface CauseGroup<T extends InboxItem> {
  cause: Cause; rows: T[]; teams: string[]; oldest: string; assigned: number;
  /** "payments" when every row is about a payment, else "exceptions". */
  noun: "payment" | "exception";
  /** The rows' own next step when they all share it, else the cause's general one. */
  nextStep: string;
  ruleIds: string[];
}

/** Open exceptions grouped by cause, largest group first (then the one with the oldest exception); rows oldest first. */
export function groupByCause<T extends InboxItem>(rows: readonly T[]): CauseGroup<T>[] {
  const map = new Map<string, { cause: Cause; rows: T[] }>();
  for (const r of rows) {
    const cause = causeOf(r);
    const g = map.get(cause.key) ?? map.set(cause.key, { cause, rows: [] }).get(cause.key)!;
    g.rows.push(r);
  }
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  return [...map.values()].map(({ cause, rows: rs }) => {
    rs.sort((a, b) => (a.openedAt < b.openedAt ? -1 : a.openedAt > b.openedAt ? 1 : a.id < b.id ? -1 : 1));
    const steps = new Set(rs.map((r) => r.nextStep));
    return {
      cause, rows: rs, teams: uniq(rs.map((r) => r.ownerRole)), oldest: rs[0].openedAt, assigned: rs.filter((r) => r.ownerName).length,
      noun: rs.every((r) => r.orderId) ? "payment" as const : "exception" as const,
      nextStep: steps.size === 1 ? rs[0].nextStep : cause.nextStep, ruleIds: uniq(rs.map((r) => r.ruleId ?? "none recorded")),
    };
  }).sort((a, b) => b.rows.length - a.rows.length || (a.oldest < b.oldest ? -1 : a.oldest > b.oldest ? 1 : a.cause.label.localeCompare(b.cause.label)));
}

/**
 * Readable display ids, EX-YYMM-NNNNN: the month (UTC) the exception was opened and its place among every exception
 * the organisation opened that month, ordered by opening time then stored id. Pass every exception (resolved ones
 * too) so resolving one never renumbers the rest.
 */
export function displayIds(rows: readonly { id: string; openedAt: string }[]): Map<string, string> {
  const sorted = [...rows].sort((a, b) => (a.openedAt < b.openedAt ? -1 : a.openedAt > b.openedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const seq = new Map<string, number>();
  const out = new Map<string, string>();
  for (const r of sorted) {
    const yymm = `${r.openedAt.slice(2, 4)}${r.openedAt.slice(5, 7)}`;
    const n = (seq.get(yymm) ?? 0) + 1;
    seq.set(yymm, n);
    out.set(r.id, `EX-${yymm}-${String(n).padStart(5, "0")}`);
  }
  return out;
}
