/**
 * v3 Step 10 (master prompt §10 screen 6, Batch view): one bank credit against the N payments of a settlement batch.
 * Built only from the engine's own bridge (bridge.ts) and the bank lines it considered, never recomputed differently:
 *   - the chain of amounts: N payments → gross → fees → refunds → net → bank credit, each with its sign;
 *   - the bank lines considered (same account and currency), which one was chosen and why, and whether the choice
 *     was ambiguous (two or more lines name the batch with the net amount);
 *   - the leftover residual: bank credit − net, exact and signed; no bank line means "no credit found", never 0;
 *   - every check in words, failing ones first.
 * Pure. It explains; it changes no decision.
 */
import { fmtFiat } from "./amounts";
import { structuredRefs, type BatchBridge } from "./bridge";
import type { BankLine, FiatCurrency } from "./types";

export interface BatchCandidate { bankLineId: string; amountMinor: bigint; valueDate: string; namesBatch: "reference" | "description" | "no"; amountEqualsNet: boolean; chosen: boolean; why: string }
export interface BatchCheck { ok: boolean; sentence: string }
export interface BatchView {
  batchId: string; currency: FiatCurrency; headline: string; payments: number;
  steps: { label: string; amountMinor: bigint; text: string }[];
  candidates: BatchCandidate[];
  ambiguity: string | null;
  residual: { minor: bigint | null; text: string };
  checks: BatchCheck[];
}

const signed = (v: bigint, c: FiatCurrency) => (v < 0n ? `−${fmtFiat(-v, c)}` : v > 0n ? `+${fmtFiat(v, c)}` : fmtFiat(0n, c));

const CHECK_WORDS: Record<string, [string, string]> = {
  linesEqualGross: ["The payments in the batch add up to its gross, to the cent.", "The payments in the batch do not add up to its gross."],
  bridgeEqualsGross: ["Every amount between your day and the gross is explained.", "Part of the gross is not explained by your day's payments."],
  grossLessFeesRefundsEqualsNet: ["Gross − fees − refunds = net, to the cent.", "Gross − fees − refunds does not equal the net."],
  netEqualsBankLine: ["The bank credit equals the net, to the cent.", "No bank credit equals the net."],
  noUnexplained: ["Nothing is unexplained.", "Some amount is unexplained."],
  perPaymentLines: ["The per-payment settlement file agrees with the batch.", "The per-payment settlement file disagrees with the batch."],
  currencyAgrees: ["Every payment and the bank credit are in the batch's currency.", "A payment or the bank credit is in another currency; nothing is converted to tie."],
  bankLineSingleUse: ["This bank credit settles this batch only.", "This bank credit is already used by another batch."],
};

export function batchView(bridge: BatchBridge, bankLines: readonly (Pick<BankLine, "bankLineId" | "currency" | "amountMinor" | "valueDate" | "description"> & Partial<Pick<BankLine, "endToEndId" | "remittanceRef">>)[]): BatchView {
  const c = bridge.currency;
  const net = bridge.lines.find((l) => l.kind === "net")?.amountMinor ?? 0n;
  const gross = bridge.lines.find((l) => l.kind === "gross");
  const n = bridge.paymentIds.length;
  const steps = bridge.lines.filter((l) => ["gross", "provider_fee", "refund_netted", "net", "exception_carved_out", "unexplained"].includes(l.kind))
    .map((l) => ({ label: l.label, amountMinor: l.amountMinor, text: l.kind === "gross" || l.kind === "net" ? fmtFiat(l.amountMinor, c) : signed(l.amountMinor, c) }));

  const candidates: BatchCandidate[] = bankLines.filter((l) => l.currency === c).map((l) => {
    const byRef = structuredRefs({ endToEndId: l.endToEndId, remittanceRef: l.remittanceRef }).includes(bridge.batchId);
    const namesBatch: BatchCandidate["namesBatch"] = byRef ? "reference" : l.description.includes(bridge.batchId) ? "description" : "no";
    const chosen = l.bankLineId === bridge.bankLineId;
    const amountEqualsNet = l.amountMinor === net;
    const why = chosen ? (amountEqualsNet ? "Chosen: it names the batch and its amount equals the net." : "Chosen because it names the batch, but its amount differs from the net, so the batch does not tie.")
      : namesBatch === "no" ? (amountEqualsNet ? "Same amount, but it does not name the batch; an amount alone never ties a batch." : "Does not name the batch.")
      : "Names the batch, but another line was preferred (a structured reference beats free text; then the lowest line id).";
    return { bankLineId: l.bankLineId, amountMinor: l.amountMinor, valueDate: l.valueDate, namesBatch, amountEqualsNet, chosen, why };
  }).filter((x) => x.chosen || x.namesBatch !== "no" || x.amountEqualsNet)
    .sort((a, b) => Number(b.chosen) - Number(a.chosen) || (a.bankLineId < b.bankLineId ? -1 : a.bankLineId > b.bankLineId ? 1 : 0));

  const fitting = candidates.filter((x) => x.namesBatch !== "no" && x.amountEqualsNet);
  const sameAmountOnly = candidates.filter((x) => x.namesBatch === "no" && x.amountEqualsNet);
  const ambiguity = fitting.length > 1 ? `${fitting.length} bank credits name this batch with the net amount (${fitting.map((x) => x.bankLineId).join(", ")}). Clearline used ${bridge.bankLineId ?? "none"}; check the other is not a duplicate.`
    : fitting.length === 0 && sameAmountOnly.length ? `${sameAmountOnly.length} bank credit${sameAmountOnly.length > 1 ? "s have" : " has"} the net amount but do${sameAmountOnly.length > 1 ? "" : "es"} not name the batch, so none was chosen.` : null;

  const chosenLine = candidates.find((x) => x.chosen);
  const residual = chosenLine ? { minor: chosenLine.amountMinor - net, text: chosenLine.amountMinor === net ? `Residual ${fmtFiat(0n, c)}: the bank credit equals the net.` : `Residual ${signed(chosenLine.amountMinor - net, c)} (bank credit − net). It stays open.` }
    : { minor: null, text: "No bank credit found for this batch, so there is no residual to show yet." };

  const checks = Object.entries(bridge.checks).filter(([k]) => CHECK_WORDS[k]).map(([k, ok]) => ({ ok: !!ok, sentence: CHECK_WORDS[k][ok ? 0 : 1] }))
    .sort((a, b) => Number(a.ok) - Number(b.ok));

  const headline = `${n} payment${n === 1 ? "" : "s"}${gross ? ` (${fmtFiat(gross.amountMinor, c)} gross)` : ""} → ${chosenLine ? `bank credit ${fmtFiat(chosenLine.amountMinor, c)}` : "no bank credit found"}: ${bridge.tied ? "tied to the cent" : "not tied"}.`;
  return { batchId: bridge.batchId, currency: c, headline, payments: n, steps, candidates, ambiguity, residual, checks };
}
