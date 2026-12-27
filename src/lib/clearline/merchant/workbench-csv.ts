/**
 * B249 (brief "every table supports … CSV export"; mockup 04-reconciliation-dark): the Reconciliation workbench as one
 * CSV. One row per unmatched payment, then one row per open invoice, so a controller can work the list in a spreadsheet.
 * A payment row carries its suggested invoice (type, rule, confidence band, difference, reason) exactly as the screen
 * shows it. Read-only: exporting proposes, matches or changes nothing.
 *
 * Amounts are exact decimals from integer base / minor units (never floats). A fiat currency Clearline has no decimals
 * for is written as minor units and says so, never guessed.
 */
import { FIAT_DECIMALS } from "./config";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";
import { suggestionTypeLabel, type WbInvoice, type WbPayment, type WbRule, type WbSuggestion } from "./workbench";

export const WORKBENCH_CSV_HEADER = [
  "list", "entity", "network", "tx_hash", "invoice", "date", "from_or_customer", "token_amount", "token", "final",
  "value", "currency", "open_amount", "due_on", "exception_id", "proposal",
  "suggested_invoice", "suggestion_type", "suggestion_rule", "confidence", "difference", "reason",
] as const;

export const WB_RULE_WORDS: Readonly<Record<WbRule, string>> = {
  reference: "Exact reference",
  tolerance: "Amount within tolerance",
  review: "To review",
};

const PROPOSAL_WORDS = { draft: "Draft proposal", awaiting_approval: "Waiting for a second person" } as const;

export function fiatDecimal(minor: string | null, currency: string | null): string {
  if (minor === null) return "";
  const dp = currency ? FIAT_DECIMALS[currency as FiatCurrency] : undefined;
  return dp === undefined ? `${minor} (minor units)` : baseUnitsToDecimal(minor, dp);
}

export function workbenchCsvRows(
  payments: readonly WbPayment[], invoices: readonly WbInvoice[], suggestions: readonly WbSuggestion[], entityName: (id: string | null) => string,
): string[][] {
  const sug = new Map(suggestions.map((x) => [x.key, x]));
  const pay = payments.map((p) => {
    const x = sug.get(p.key);
    return [
      "Unmatched payment", entityName(p.entityId), p.network, p.txHash, p.claimOrderId ?? "", p.at, p.from,
      baseUnitsToDecimal(p.baseUnits, p.decimals), p.symbol, p.finalised ? "yes" : "no",
      fiatDecimal(p.creditedMinor, p.currency), p.currency ?? "", "", "", p.exceptionId ?? "", p.proposal ? PROPOSAL_WORDS[p.proposal] : "",
      x?.orderId ?? "", x ? suggestionTypeLabel(x) : "", x ? WB_RULE_WORDS[x.rule] : "", x ? (x.closeCall ? "Too close to call" : x.band) : "",
      x ? fiatDecimal(x.differenceMinor, x.currency) : "", x?.reason ?? "",
    ];
  });
  const inv = invoices.map((i) => [
    "Open invoice", entityName(i.entityId), i.network ?? "", "", i.orderId, i.issuedAt, i.customer ?? "", "", "", "",
    fiatDecimal(i.amountMinor, i.currency), i.currency, fiatDecimal(i.openMinor, i.currency), i.dueOn ?? "", "", "",
    "", "", "", "", "", "",
  ]);
  return [[...WORKBENCH_CSV_HEADER], ...pay, ...inv];
}
