/**
 * Payment timeline (display only): the five places a payment passes through (order, provider record, on-chain
 * transfer, settlement batch, bank line), each ticked, flagged or not yet, derived from the match record the payment
 * page already loads. It reads the stored decision; it never decides, matches or changes anything.
 */
import { fmtFiat, fmtToken } from "./amounts";
import type { FiatCurrency } from "./types";

export type TimelineState = "done" | "review" | "exception" | "not_yet";
export type TimelineKey = "order" | "provider" | "transfer" | "batch" | "bank";
export interface TimelineStep { key: TimelineKey; title: string; state: TimelineState; fact: string | null; why: string | null }

export interface TimelineInput {
  decision: string; decidingStep: number; ruleId: string;
  invoice: { amountMinor: string; currency: string; price?: { baseUnits: string } };
  transfers: { txHash: string; amountBaseUnits: string; decimals: number; symbol: string; confirmations: number }[];
  pending: { txHash: string }[];
  providerRecords: { statusClaim: string; creditedMinor: string; batchId?: string }[];
  bank: { batchIds: string[]; batchTied: boolean; bankLineIds: string[] };
  bankLines: { lineId: string; amountMinor: string; currency: string }[];
  attention: { reason: string; nextStep: string } | null;
  differences: { reason: string }[];
  balanceLabel: string;
}

const TITLES: Record<TimelineKey, string> = { order: "Order", provider: "Provider record", transfer: "On-chain transfer", batch: "Settlement batch", bank: "Bank line" };
const ORDER: TimelineKey[] = ["order", "provider", "transfer", "batch", "bank"];

/** Which step a rule points at, and a few plain words why. Rules not listed fall back on the deciding step. */
const RULES: [RegExp, TimelineKey, string][] = [
  [/^M1\.finality\./, "transfer", "Not final yet"],
  [/^M1\.identity\./, "transfer", "Token not recognised"],
  [/^M2\.reference\.no_chain_transfer$/, "transfer", "No transfer to this order's address"],
  [/^M2\./, "transfer", "Not linked to this order"],
  [/^M3\.batch\.held_by_provider$/, "provider", "Held by the provider"],
  [/^M3\.batch\.unknown_batch$/, "batch", "Not in the settlement report"],
  [/^M3\.batch\./, "batch", "Batch does not fit"],
  [/^M3\./, "order", "Does not fit the invoice"],
  [/^M4\.tolerance\.underpayment/, "transfer", "Paid short, beyond tolerance"],
  [/^M4\.tolerance\.overpayment/, "transfer", "Paid over, beyond tolerance"],
  [/^M4\.tolerance\.unexplained$/, "provider", "Credit differs, unexplained"],
  [/^M4\.tolerance\.explained_outside_band$/, "transfer", "Explained difference, outside tolerance"],
  [/^M4\./, "transfer", "Difference outside tolerance"],
  [/^M5\.batch\.not_tied$/, "batch", "Does not tie to the cent"],
  [/^M5\./, "batch", "Batch needs a look"],
];
const BY_STEP: Record<number, TimelineKey> = { 1: "transfer", 2: "transfer", 3: "order", 4: "transfer", 5: "batch" };

const money = (minor: string, cur: string) => fmtFiat(BigInt(minor), cur as FiatCurrency);
const shortHash = (h: string) => (h.length > 12 ? `${h.slice(0, 6)}\u2060…\u2060${h.slice(-4)}` : h);
/** Internal check names in parentheses ("(noUnexplained)") stay in the technical detail, not in the sentence. */
export const plainReason = (s: string) => s.replace(/\s*\([a-z]+[A-Z][A-Za-z]*\)/g, "").trim();

export function paymentTimeline(x: TimelineInput): { steps: TimelineStep[]; summary: string; nextStep: string | null } {
  const flagged = x.decision === "exception" || x.decision === "suggested_for_review";
  const hit = flagged ? RULES.find(([re]) => re.test(x.ruleId)) : undefined;
  const flagAt: TimelineKey | null = flagged ? (hit?.[1] ?? BY_STEP[x.decidingStep] ?? "order") : null;
  const flagState: TimelineState = x.decision === "exception" ? "exception" : "review";
  const why = hit?.[2] ?? (x.decision === "exception" ? "Exception" : "Needs review");

  const cur = x.invoice.currency;
  const batchId = x.bank.batchIds[0] ?? x.providerRecords.find((r) => r.batchId)?.batchId ?? null;
  const facts: Record<TimelineKey, { fact: string | null; present: boolean }> = {
    order: { fact: x.invoice.price ? `Invoice ${x.invoice.price.baseUnits} base units (priced in a token)` : `Invoice ${money(x.invoice.amountMinor, cur)}`, present: true },
    provider: x.providerRecords.length === 0 ? { fact: null, present: false }
      : x.providerRecords.length === 1 ? { fact: `Provider: ${x.providerRecords[0].statusClaim.replace(/_/g, " ")}, credits ${money(x.providerRecords[0].creditedMinor, cur)}`, present: true }
      : { fact: `${x.providerRecords.length} provider records, credit ${money(x.providerRecords.reduce((a, r) => a + BigInt(r.creditedMinor), 0n).toString(), cur)}`, present: true },
    transfer: x.transfers.length === 1 ? { fact: `${fmtToken(BigInt(x.transfers[0].amountBaseUnits), x.transfers[0].decimals, x.transfers[0].symbol)} · ${shortHash(x.transfers[0].txHash)}, ${x.transfers[0].confirmations} confirmations`, present: true }
      : x.transfers.length > 1 ? { fact: `${x.transfers.length} transfers, all final`, present: true }
      : x.pending.length ? { fact: `${x.pending.length} transfer${x.pending.length > 1 ? "s" : ""} seen, not final yet`, present: false }
      : { fact: null, present: false },
    batch: batchId ? { fact: x.bank.batchTied ? `Batch ${batchId} tied` : `Batch ${batchId}, not tied`, present: x.bank.batchTied } : { fact: null, present: false },
    bank: x.bankLines.length ? { fact: x.bankLines.map((l) => `Bank line ${l.lineId} ${money(l.amountMinor, l.currency)}`).join("; "), present: true }
      : x.bank.bankLineIds.length ? { fact: `Bank line ${x.bank.bankLineIds.join(", ")}`, present: true }
      : { fact: null, present: false },
  };

  const steps = ORDER.map((key): TimelineStep => {
    const f = facts[key];
    if (key === flagAt) return { key, title: TITLES[key], state: flagState, fact: f.fact, why };
    return { key, title: TITLES[key], state: f.present ? "done" : "not_yet", fact: f.fact, why: null };
  });

  const summary = x.attention ? plainReason(x.attention.reason)
    : x.decision === "matched_with_difference" && x.differences[0] ? plainReason(x.differences[0].reason)
    : x.decision === "matched" ? `No differences: the records agree, and the invoice is ${x.balanceLabel}.`
    : x.balanceLabel;
  return { steps, summary, nextStep: x.attention?.nextStep ?? null };
}
