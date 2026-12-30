import { FIAT_DECIMALS } from "../merchant/config";
import { formatUnits } from "@/lib/chain/abi";
import { trimUnits } from "../merchant/overview";
import { exceptionTypeLabel } from "../merchant/close-cockpit";
import { slaDays, type QueueAmount, type QueueStatus } from "../merchant/exception-queue";
import { bandOf } from "../merchant/lineage";

/**
 * v4 M5 part 3: the public shapes of a match and an exception in /v1. Pure. Money is an exact decimal string; an amount
 * Clearline does not know (no recorded rate) is null, never 0. Confidence is the engine's stated band, not a probability.
 */
export function decimalMinor(minor: string, currency: string): string {
  const v = BigInt(minor), d = (FIAT_DECIMALS as Record<string, number>)[currency] ?? 2;
  return `${v < 0n ? "-" : ""}${formatUnits(v < 0n ? -v : v, d)}`;
}

export interface ApprovedSource {
  status: "paid" | "part_paid" | "over_allocated"; paidMinor: string; remainingMinor: string; paymentIds: readonly string[]; approvedAt: Date; ruleId: string;
  transfers: readonly { network: string; txHash: string; logIndex: number }[];
}
/**
 * v4 M5 (B123): an invoice no run decided but two people matched by hand. Paid within tolerance is a match (with a
 * difference when a remainder is left inside the tolerance); part paid or over allocated is for a person to review.
 */
export function allocationMatchSource(inv: { orderId: string; entityId: string; amountMinor: bigint; currency: string }, a: ApprovedSource): MatchSource {
  const rest = BigInt(a.remainingMinor);
  const decision = a.status !== "paid" ? "suggested_for_review" : rest === 0n ? "matched" : "matched_with_difference";
  const paid = `${decimalMinor(a.paidMinor, inv.currency)} ${inv.currency}`;
  const reason = a.status === "paid" ? `Matched to ${inv.orderId} by hand: one person proposed ${paid} and a different Approver approved it.`
    : a.status === "part_paid" ? `Two people approved ${paid} of ${inv.orderId}; the rest is still open.` : `Two people approved ${paid} on ${inv.orderId}, more than the invoice: a person must look.`;
  return {
    orderId: inv.orderId, entityId: inv.entityId, decision, ruleId: a.ruleId, settled: false, decidedAt: a.approvedAt, reason, facts: a.status === "paid" ? ["Approved by a second person"] : [],
    invoiceMinor: inv.amountMinor.toString(), currency: inv.currency, creditedMinor: a.paidMinor, openMinor: (rest > 0n ? rest : 0n).toString(), differences: [], transfers: a.transfers, approved: a,
  };
}
export interface MatchSource {
  orderId: string; entityId: string; decision: string; ruleId: string; settled: boolean; decidedAt: Date; reason: string;
  /** v4 M2: the facts behind a closed match, as the screens show them (matchReasons); empty when it is not closed. */
  facts: readonly string[];
  invoiceMinor: string | null; currency: string; creditedMinor: string | null; openMinor: string | null;
  differences: readonly { type: string; amountMinor: string | null; currency: string }[];
  transfers: readonly { network: string; txHash: string; logIndex: number }[];
  /** v4 M5 (B123): what two people approved on this invoice (allocations), when anything; the run's own decision is `decision`. */
  approved?: ApprovedSource | null;
}
export function apiMatch(m: MatchSource) {
  const money = (v: string | null) => (v === null ? null : decimalMinor(v, m.currency));
  return {
    id: m.orderId, invoice_id: m.orderId, entity_id: m.entityId, status: m.decision, confidence: bandOf(m.decision).toLowerCase(), reason: m.reason, reason_facts: [...m.facts], rule_id: m.ruleId,
    currency: m.currency, invoice_amount: money(m.invoiceMinor), credited_amount: money(m.creditedMinor), open_amount: money(m.openMinor),
    differences: m.differences.map((d) => ({ type: d.type, amount: d.amountMinor === null ? null : decimalMinor(d.amountMinor, d.currency), currency: d.currency })),
    /** The ids GET /transfers returns. */
    transfer_ids: m.transfers.map((x) => `${x.network}:${x.txHash}:${x.logIndex}`),
    settled: m.settled, decided_at: m.decidedAt.toISOString(),
    approved_allocations: m.approved ? { status: m.approved.status, amount: decimalMinor(m.approved.paidMinor, m.currency), payment_ids: [...m.approved.paymentIds], approved_at: m.approved.approvedAt.toISOString() } : null,
  };
}
export type ApiMatch = ReturnType<typeof apiMatch>;

export interface ExceptionSource {
  id: string; orderId: string | null; entityId: string | null; type: string; queueStatus: QueueStatus; amount: QueueAmount; receipt: { network: string; txHash: string; logIndex: number } | null;
  ownerRole: string; ownerUserId: string | null; reason: string; nextStep: string; openedAt: string; closedAt: string | null; suggestion: { sentence: string } | null;
  /** The entity's own age target for this type (B108); the default targets when absent. */
  targetDays?: number;
  /** B294/B297: the stored transfer a transfer-level exception (no invoice, no receipt) is about; null or absent otherwise. */
  seen?: { network: string; txHash: string; logIndex: number; amount: QueueAmount } | null;
}
export function apiException(e: ExceptionSource) {
  // B297: a transfer-level exception (a look-alike sender's dust, a look-alike token) has no amount or receipt of its
  // own; it names the transfer it was raised on, as the screen (B294) and the CSV (B296) do
  const a = e.amount ?? e.seen?.amount ?? null, t = e.receipt ?? e.seen ?? null;
  return {
    id: e.id, invoice_id: e.orderId, entity_id: e.entityId, type: e.type, type_label: exceptionTypeLabel(e.type), status: e.queueStatus,
    /** Signed: negative = short of the invoice, positive = over it (or a receipt no invoice claims). */
    amount: a === null || a.kind === "needs_rate" ? null : a.kind === "fiat" ? { value: decimalMinor(a.minor, a.currency), currency: a.currency } : { value: trimUnits(formatUnits(BigInt(a.base), a.decimals)), currency: a.symbol },
    transfer_id: t ? `${t.network}:${t.txHash}:${t.logIndex}` : null,
    owner_role: e.ownerRole, assigned: e.ownerUserId !== null, reason: e.reason, next_step: e.nextStep, suggested_resolution: e.suggestion?.sentence ?? null,
    opened_at: e.openedAt, due_at: new Date(Date.parse(e.openedAt) + (e.targetDays ?? slaDays(e.type)) * 86_400_000).toISOString(), closed_at: e.closedAt,
  };
}
export type ApiException = ReturnType<typeof apiException>;

/**
 * v4 M5 (B133): the public shape of an invoice in /v1, from the same rows and status words as the Invoices screen
 * (invoicesList). Money is an exact decimal string; an amount Clearline does not know is null, never 0. Customer and due
 * date come only from the invoice or its accounting-system copy, never guessed.
 */
export interface InvoiceSource {
  orderId: string; entityId: string; issuedAt: string; currency: string; amountMinor: string | null; openMinor: string | null; state: string;
  token: { base: string; decimals: number; symbol: string; network: string } | null; hasPayment: boolean; exceptionId: string | null; network: string | null;
  customer: string | null; dueOn: string | null;
}
export function apiInvoice(i: InvoiceSource) {
  const money = (v: string | null) => (v === null ? null : decimalMinor(v, i.currency));
  return {
    id: i.orderId, entity_id: i.entityId, status: i.state, customer: i.customer, issued_at: i.issuedAt, due_on: i.dueOn,
    currency: i.currency, amount: money(i.amountMinor), open_amount: money(i.openMinor),
    token_amount: i.token ? { value: trimUnits(formatUnits(BigInt(i.token.base), i.token.decimals)), symbol: i.token.symbol, network: i.token.network } : null,
    network: i.network, has_payment: i.hasPayment, exception_id: i.exceptionId,
  };
}
export type ApiInvoice = ReturnType<typeof apiInvoice>;

/**
 * v4 M5 (B139): the public shape of a listed wallet in /v1, from the same rows as the Wallets screen's Listed and Removed
 * tabs (walletViews). Only wallets the organisation listed; never an address merely seen in a transfer. The sync words
 * are the screen's own; a block or lag Clearline does not know is null, never 0.
 */
export interface WalletSource {
  id: string; entityId: string; network: string; address: string; label: string | null; removed: boolean;
  tokens: readonly string[]; transfersAll: number; lastBlock: number | null; lastAt: string | null; lag: number | null; status: string;
}
export function apiWallet(w: WalletSource) {
  return {
    id: w.id, entity_id: w.entityId, network: w.network, address: w.address, label: w.label, status: w.removed ? "removed" : "active",
    tokens: [...w.tokens], transfers: w.transfersAll, last_block: w.lastBlock, last_transfer_at: w.lastAt, lag_blocks: w.lag, sync_status: w.status,
  };
}
export type ApiWallet = ReturnType<typeof apiWallet>;

/** A page cursor of plain strings: opaque to the caller, refused unless it is exactly what this API returned in shape. */
export const encodeKey = (parts: readonly string[]) => Buffer.from(JSON.stringify(parts), "utf8").toString("base64url");
export function decodeKey(s: string, n: number): string[] | null {
  try {
    const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;
    return Array.isArray(v) && v.length === n && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 200) ? (v as string[]) : null;
  } catch { return null; }
}
