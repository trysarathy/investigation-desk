import { FIAT_DECIMALS } from "./config";
import type { PostingRulesCatalogue } from "./posting-rules";
import { baseUnitsToDecimal } from "./transactions-csv";

/** The sign-off page's words for a pattern's status (shared with the page, so the file and the screen never differ). */
export const POSTING_RULE_STATUS: Record<string, { label: string; tone: "amber" | "info" | "plain" }> = {
  built_pending_sign_off: { label: "Built: proposed today, pending sign-off", tone: "amber" },
  drafted_not_built: { label: "Drafted: not built, nothing proposed", tone: "info" },
  listed_by_reference: { label: "Listed by reference (earlier receipts product)", tone: "plain" },
};
/** The page's sections, in the page's order. */
export const POSTING_RULE_GROUPS: [string, string][] = [["document_a", "Document A: merchant reconciliation"], ["fx", "Other-currency balances (FX)"], ["token_priced", "Token-priced invoices"], ["own_wallet", "Payments to your own wallet"], ["receipts", "USDC invoice receipts (docs/POSTING_RULES.md §4)"]];

export const POSTING_RULES_CSV_HEADER = [
  "version", "catalogue_sha256", "section", "pattern", "title", "status", "when", "debit_rule", "credit_rule",
  "example", "currency", "entry_date", "computed_by", "account", "account_name", "debit", "credit", "on_approval", "note",
] as const;

/**
 * Posting rules sign-off "Export CSV" (B157): the exact version the page shows, so an Admin can hand the rules and their
 * worked examples to an accountant before signing. One line per journal line of every worked example, in the page's
 * order (section, then pattern, then example, then line); an example that books nothing is one line with the account
 * columns empty and its reason in `note`. Every line repeats the version and the catalogue's SHA-256, so a line cut from
 * the file still says which version it belongs to. Amounts are exact decimals in the example's own currency, from the
 * engine's minor units (never through a float). Every figure is fictional (the page's worked examples). Cells are made
 * safe for a spreadsheet by the caller (draftCell).
 */
export function postingRulesCsvRows(cat: PostingRulesCatalogue): string[][] {
  const out: string[][] = [[...POSTING_RULES_CSV_HEADER]];
  for (const [grp, section] of POSTING_RULE_GROUPS) {
    for (const p of cat.patterns.filter((x) => x.group === grp)) {
      const head = [cat.version, cat.sha256, section, p.id, p.title, POSTING_RULE_STATUS[p.status]?.label ?? p.status, p.when, p.debit, p.credit];
      if (p.examples.length === 0) { out.push([...head, "", "", "", "", "", "", "", "", "", "No worked example"]); continue; }
      for (const e of p.examples) {
        const ex = [e.title, e.currency, e.entryDate ?? "", e.source];
        const money = (minor: string) => baseUnitsToDecimal(minor, FIAT_DECIMALS[e.currency] ?? 2);
        if (e.lines.length === 0) { out.push([...head, ...ex, "", "", "", "", "", `No entry: ${e.noEntry ?? ""}. ${e.memo}`.trim()]); continue; }
        for (const l of e.lines) out.push([...head, ...ex, l.account, l.accountName, l.side === "debit" ? money(l.amountMinor) : "", l.side === "credit" ? money(l.amountMinor) : "", l.onApproval ?? "", e.memo]);
      }
    }
  }
  return out;
}
