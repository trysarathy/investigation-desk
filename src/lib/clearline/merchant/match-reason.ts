/**
 * v4 M2 (brief: "every match gets a confidence score and a plain-English reason"): why a payment belongs to its
 * invoice, as short facts, e.g. "Amount equal · paid to the address issued for this invoice · provider record names this
 * transaction · paid 12 min after the invoice".
 *
 * Pure: every fact is read from the stored match record, nothing is looked up or guessed. A fact that is not on record
 * is left out, never written as a doubt or a promise. The engine never uses the sender or the time to decide
 * (match.ts, steps 1 and 2), so the sender's address is not named here and the time is given only as context.
 *
 * B138 (brief: "sender wallet on file"): when the company's own address list records every sender as a registered
 * wallet (the stored `senderFacts`, the same fact the payment page shows), the reasons say so, as context. It is a
 * recorded fact, never a judgement, and the engine still does not use it to decide.
 */
export interface ReasonTransfer { network: string; txHash: string; timestamp: string; quoteId?: string; linkId?: string; senderFacts?: readonly string[] }
export interface ReasonInput {
  decision: string;
  differences: number;
  transfers: readonly ReasonTransfer[];
  /** The provider's records of this payment; `transferRef` is there when a record names the transaction. */
  records: readonly { transferRef?: { network: string; txHash: string } }[];
  issuedAt: string;
  /** The entity's offset, so an invoice that carries a date and no time is counted in days. */
  utcOffsetMinutes: number;
}

const DAY = 86_400_000, HOUR = 3_600_000, MINUTE = 60_000;
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
/** Tron and the EVM chains write hashes in either case; Solana signatures are case sensitive. */
const hash = (network: string, h: string) => (network === "solana" ? h : h.toLowerCase().replace(/^0x/, ""));

/** "paid 12 min after the invoice"; whole days when the invoice carries only a date; null when a time is unreadable. */
export function paidAfter(paidAt: string, issuedAt: string, utcOffsetMinutes: number): string | null {
  const paid = Date.parse(paidAt), issued = Date.parse(issuedAt);
  if (Number.isNaN(paid) || Number.isNaN(issued)) return null;
  const off = utcOffsetMinutes * MINUTE;
  // midnight, in UTC or on the entity's own clock, means the file gave a date and no time
  const utcMidnight = issued % DAY === 0;
  if (utcMidnight || (issued + off) % DAY === 0) {
    const days = Math.floor((paid + off) / DAY) - Math.floor((utcMidnight ? issued : issued + off) / DAY);
    return days === 0 ? "paid on the invoice date" : `paid ${count(Math.abs(days), "day")} ${days > 0 ? "after" : "before"} the invoice date`;
  }
  const gap = Math.abs(paid - issued), side = paid >= issued ? "after" : "before";
  if (gap < MINUTE) return "paid within a minute of the invoice";
  const text = gap < HOUR ? `${Math.floor(gap / MINUTE)} min` : gap < 2 * DAY ? `${Math.floor(gap / HOUR)} h` : count(Math.floor(gap / DAY), "day");
  return `paid ${text} ${side} the invoice`;
}

/** The facts behind a match, in reading order. Empty for a payment that is not closed: its rule says what is wrong. */
export function matchReasons(x: ReasonInput): string[] {
  const closed = x.decision === "matched" || x.decision === "matched_with_difference";
  if (!closed || x.transfers.length === 0) return [];
  const n = x.transfers.length, out: string[] = [];
  out.push(x.decision === "matched" && x.differences === 0 ? "Amount equal" : "Amount within your tolerance");
  if (x.transfers.every((t) => t.quoteId || t.linkId)) out.push(n === 1 ? "paid to the address issued for this invoice" : `all ${n} transfers paid to addresses issued for this invoice`);
  const named = new Set(x.records.flatMap((r) => (r.transferRef ? [`${r.transferRef.network}:${hash(r.transferRef.network, r.transferRef.txHash)}`] : [])));
  if (x.transfers.every((t) => named.has(`${t.network}:${hash(t.network, t.txHash)}`))) out.push(n === 1 ? "provider record names this transaction" : "provider records name every transaction");
  if (x.transfers.every((t) => t.senderFacts?.includes("registered_wallet"))) out.push(n === 1 ? "sender is a registered wallet" : "every sender is a registered wallet");
  const first = [...x.transfers].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))[0];
  const when = paidAfter(first.timestamp, x.issuedAt, x.utcOffsetMinutes);
  if (when) out.push(n === 1 ? when : `first ${when}`);
  return out;
}
/** One line for a screen, or null when there is nothing to say. */
export const matchReasonLine = (x: ReasonInput): string | null => matchReasons(x).join(" · ") || null;
