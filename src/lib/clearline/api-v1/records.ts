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

export interface MatchSource {
  orderId: string; entityId: string; decision: string; ruleId: string; settled: boolean; decidedAt: Date; reason: string;
  /** v4 M2: the facts behind a closed match, as the screens show them (matchReasons); empty when it is not closed. */
  facts: readonly string[];
  invoiceMinor: string | null; currency: string; creditedMinor: string | null; openMinor: string | null;
  differences: readonly { type: string; amountMinor: string | null; currency: string }[];
  transfers: readonly { network: string; txHash: string; logIndex: number }[];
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
  };
}
export type ApiMatch = ReturnType<typeof apiMatch>;

export interface ExceptionSource {
  id: string; orderId: string | null; entityId: string | null; type: string; queueStatus: QueueStatus; amount: QueueAmount; receipt: { network: string; txHash: string; logIndex: number } | null;
  ownerRole: string; ownerUserId: string | null; reason: string; nextStep: string; openedAt: string; closedAt: string | null; suggestion: { sentence: string } | null;
  /** The entity's own age target for this type (B108); the default targets when absent. */
  targetDays?: number;
}
export function apiException(e: ExceptionSource) {
  const a = e.amount;
  return {
    id: e.id, invoice_id: e.orderId, entity_id: e.entityId, type: e.type, type_label: exceptionTypeLabel(e.type), status: e.queueStatus,
    /** Signed: negative = short of the invoice, positive = over it (or a receipt no invoice claims). */
    amount: a === null || a.kind === "needs_rate" ? null : a.kind === "fiat" ? { value: decimalMinor(a.minor, a.currency), currency: a.currency } : { value: trimUnits(formatUnits(BigInt(a.base), a.decimals)), currency: a.symbol },
    transfer_id: e.receipt ? `${e.receipt.network}:${e.receipt.txHash}:${e.receipt.logIndex}` : null,
    owner_role: e.ownerRole, assigned: e.ownerUserId !== null, reason: e.reason, next_step: e.nextStep, suggested_resolution: e.suggestion?.sentence ?? null,
    opened_at: e.openedAt, due_at: new Date(Date.parse(e.openedAt) + (e.targetDays ?? slaDays(e.type)) * 86_400_000).toISOString(), closed_at: e.closedAt,
  };
}
export type ApiException = ReturnType<typeof apiException>;

/** A page cursor of plain strings: opaque to the caller, refused unless it is exactly what this API returned in shape. */
export const encodeKey = (parts: readonly string[]) => Buffer.from(JSON.stringify(parts), "utf8").toString("base64url");
export function decodeKey(s: string, n: number): string[] | null {
  try {
    const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;
    return Array.isArray(v) && v.length === n && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 200) ? (v as string[]) : null;
  } catch { return null; }
}
