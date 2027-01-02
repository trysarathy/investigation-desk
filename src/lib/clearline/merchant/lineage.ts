/**
 * v4 M3b (03-transaction-detail-dark, brief "Transaction detail (lineage: Chain event → Normalized transfer → Match →
 * Journal entry → Xero sync)"): the five steps a payment went through, from facts Clearline already stored.
 *
 * Pure: no I/O, no clock. Every line says only what a stored record says; a step with no record is "not yet" and says
 * why, never a made-up value. The match band is the stated rule of explain.ts (BAND_RULE), not a probability.
 */
import { fmtFiat, fmtToken, fmtTokenExact } from "./amounts";
import { FIAT_DECIMALS } from "./config";
import type { FiatCurrency } from "./types";
import { BAND_RULE, type MatchBand } from "./explain";

export type LineageState = "done" | "waiting" | "not_started";
export interface LineageStep {
  key: "chain" | "normalized" | "match" | "journal" | "sync"; title: string; state: LineageState; line: string; detail: string[];
  /** B228: a short stated fact shown as a tag under the step, e.g. "Verified issuer contract"; never a guess. */
  badge?: string;
  /** B229 (mockup 03 "9f3a…c21e Tronscan ↗"): the transaction on its block explorer; `hash` is how detail[0] starts. */
  explorer?: { href: string; label: string; hash: string };
}

export interface LineageTransfer {
  network: string; networkLabel: string; txHash: string; logIndex: number; block: number; confirmations: number;
  symbol: string; tokenContract: string; amountBaseUnits: string; decimals: number; toLabel: string | null; to: string;
  finality: { state: "final" | "pending" | "unknown"; label: string } | null;
  /** B228: the token contract is on Clearline's list of the issuers' own contracts (token_config). */
  issuerContract?: boolean;
  /** B229: the transaction's block-explorer page and the explorer's name, or null for a network without one. */
  explorer?: { href: string; label: string } | null;
}
export interface LineageJournal { id: string; status: string; lines: { side: "debit" | "credit"; account: string; amountMinor: string }[]; currency: string; requiresApproval: boolean }
export interface LineageSync { status: string; postedAt: string | null }
export interface LineageInput {
  orderId: string;
  transfer: LineageTransfer | null;
  pendingTransfers: number;
  decision: "matched" | "matched_with_difference" | "suggested_for_review" | "exception" | string;
  ruleId: string;
  /** Plain-English difference words, e.g. "underpaid USD -12.40". */
  differences: string[];
  /** Why the payment belongs to this invoice (match-reason.ts), or null when it is not closed. */
  reason?: string | null;
  /**
   * B302 (brief: a plain-English reason on every match): why the engine held a payment it did not close, in the
   * engine's own words (its stored attention reason, e.g. "Settlement batch … does not tie to the cent."), or null.
   * Shown only when the payment is not closed; a closed payment says why it belongs to the invoice instead.
   */
  heldBecause?: string | null;
  /**
   * B291 (mockup 03 Match "INV-20481 · Lumen Retail · confidence 0.82"): the invoice's customer, as the Invoices screen
   * names it (B223), or null when no source names one (never guessed). It names whose invoice this is, not who paid.
   */
  customer?: string | null;
  journal: LineageJournal | null;
  sync: LineageSync | null;
  /** CLEARLINE_XERO_POSTING: real posting is off until the founder's F2 sign-off. */
  postingEnabled: boolean;
}

/**
 * B392 (mockup 03 "TRC-20 Transfer"): the token standard whose `Transfer` event the chain step read. ERC-20 defines
 * `event Transfer(address indexed _from, address indexed _to, uint256 _value)` (https://eips.ethereum.org/EIPS/eip-20);
 * TRON's TRC-20 interface has the same event (https://developers.tron.network/docs/trc20-protocol-interface). Only the
 * networks Clearline reads as such event logs are named; any other (Solana, TON) keeps the plain word, never a guess.
 */
const EVENT_STANDARD: Record<string, string> = { tron: "TRC-20", ethereum: "ERC-20", base: "ERC-20", polygon: "ERC-20", arbitrum_one: "ERC-20" };
export const transferEventName = (network: string): string => {
  const std = EVENT_STANDARD[network.replaceAll("-", "_")];
  return std ? `${std} Transfer` : "Transfer";
};

const short = (h: string) => (h.length > 14 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h);
export const bandOf = (decision: string): MatchBand => (decision === "matched" ? "High" : decision === "matched_with_difference" ? "Medium" : "Low");
const DECISION_WORDS: Record<string, string> = { matched: "Matched", matched_with_difference: "Matched with a difference", suggested_for_review: "Needs review", exception: "Exception" };
const balanced = (j: LineageJournal) => {
  let d = 0n, c = 0n;
  for (const l of j.lines) { if (l.side === "debit") d += BigInt(l.amountMinor); else c += BigInt(l.amountMinor); }
  return d === c;
};
const SYNC_WORDS: Record<string, string> = { posted: "Posted to Xero", sending: "Sending to Xero", failed: "Xero refused it", pending: "Waiting to send" };

export function buildLineage(x: LineageInput): LineageStep[] {
  const t = x.transfer;
  const chain: LineageStep = t
    ? { key: "chain", title: "Chain event", state: t.finality?.state === "final" ? "done" : "waiting",
        line: `${t.networkLabel} · block ${t.block.toLocaleString("en-US")} · ${transferEventName(t.network)} · log ${t.logIndex}`,
        detail: [`${short(t.txHash)} · ${t.confirmations.toLocaleString("en-US")} confirmations${t.finality ? ` · ${t.finality.label}` : ""}`],
        ...(t.explorer ? { explorer: { ...t.explorer, hash: short(t.txHash) } } : {}) }
    : { key: "chain", title: "Chain event", state: x.pendingTransfers ? "waiting" : "not_started",
        line: x.pendingTransfers ? `${x.pendingTransfers} transfer${x.pendingTransfers === 1 ? "" : "s"} seen, not final yet` : "No on-chain transfer recorded for this invoice", detail: [] };
  const normalized: LineageStep = t
    ? { key: "normalized", title: "Normalized transfer", state: "done",
        line: `${fmtTokenExact(BigInt(t.amountBaseUnits), t.decimals, t.symbol)} → ${t.toLabel ?? short(t.to)}`,
        detail: [`raw ${t.amountBaseUnits} · decimals ${t.decimals} · contract ${short(t.tokenContract)}`],
        ...(t.issuerContract ? { badge: "Verified issuer contract" } : {}) }
    : { key: "normalized", title: "Normalized transfer", state: "not_started", line: "Nothing to normalize yet", detail: [] };
  const band = bandOf(x.decision);
  const closed = x.decision === "matched" || x.decision === "matched_with_difference";
  const match: LineageStep = { key: "match", title: "Match", state: closed ? "done" : "waiting",
    line: `${x.orderId}${x.customer?.trim() ? ` · ${x.customer.trim()}` : ""} · ${DECISION_WORDS[x.decision] ?? x.decision} · ${band} confidence`,
    detail: [...(x.reason ? [x.reason] : !closed && x.heldBecause?.trim() ? [x.heldBecause.trim()] : []), ...(x.differences.length ? [x.differences.join(" · ")] : []), `Rule ${x.ruleId}. ${BAND_RULE[band]}`] };
  const j = x.journal;
  const journal: LineageStep = j
    ? { key: "journal", title: "Journal entry", state: "done",
        line: `${j.id} · ${j.status === "proposed" ? "draft" : j.status} · ${balanced(j) ? "balanced" : "not balanced"}`,
        detail: [j.lines.map((l) => `${l.side === "debit" ? "Dr" : "Cr"} ${l.account} ${l.amountMinor === "0" ? "0" : fmtMinor(l.amountMinor, j.currency)}`).join(" · "),
          ...(j.requiresApproval ? ["Posts only after the write-off is approved"] : [])] }
    : { key: "journal", title: "Journal entry", state: "not_started", line: closed ? "No journal proposed for this payment yet" : "Proposed once the payment is matched", detail: [] };
  const s = x.sync;
  const sync: LineageStep = s && s.status === "posted"
    ? { key: "sync", title: "Xero sync", state: "done", line: SYNC_WORDS.posted, detail: s.postedAt ? [`Posted ${s.postedAt}`] : [] }
    : { key: "sync", title: "Xero sync", state: s ? "waiting" : "not_started",
        line: s ? SYNC_WORDS[s.status] ?? s.status : j ? "Awaiting approval" : "Not started",
        detail: [x.postingEnabled ? "Requires a Finance approver · nothing is written to Xero before that" : "Posting to Xero is off on this server · nothing written to Xero"] };
  return [chain, normalized, match, journal, sync];
}

/** A journal line's fiat amount, exactly (bigint); an unknown currency shows its minor units, never a guess. */
function fmtMinor(minor: string, currency: string): string {
  return currency in FIAT_DECIMALS ? fmtFiat(BigInt(minor), currency as FiatCurrency) : `${minor} minor units ${currency}`;
}

/** The stored transfer fields the "Raw event" block shows (B230); a subset of StoredTransfer. */
export interface RawEventTransfer { txHash: string; block: number; logIndex: number; from: string; to: string; amountBaseUnits: string; tokenContract: string }

/**
 * B230 (mockup 03 "RAW EVENT" under the lineage): the decoded Transfer event exactly as Clearline stored it, as JSON.
 * Every value is the stored one, in full (never shortened, never rounded: `value` stays the base-unit string);
 * nothing is added that the record does not hold (no block hash: the stored transfer has none). The full provider
 * log stays on the Raw tab.
 */
export function rawEventJson(t: RawEventTransfer): string {
  return JSON.stringify({ tx_hash: t.txHash, block: t.block, event: "Transfer", log_index: t.logIndex, from: t.from, to: t.to, value: t.amountBaseUnits, token_contract: t.tokenContract }, null, 2);
}
