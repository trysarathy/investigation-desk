import { PAID_LABELS, type PaidState } from "./paid";

/**
 * v4 M3b Trade cases "Export CSV" (B190; brief design rules: "Every table supports ... CSV export"). One row per case,
 * in the Trade cases table's order (newest first) and words. The credit amount is the screen's exact text (minor units
 * formatted, never a float). Pure, so the columns are tested without a database.
 */
export const TRADE_CASES_CSV_HEADER = [
  "reference", "title", "exporter", "importer", "lc_number", "credit_amount", "currency", "expiry",
  "documents_presented", "possible_discrepancies", "open_discrepancies", "paid", "opened_utc", "case_id",
] as const;

export interface TradeCaseCsvInput {
  id: string; reference: string; title: string; createdAt: string; lcNumber: string | null; amount: string | null; currency: string | null;
  expiryDate: string | null; documents: number; findings: number; openFindings: number; paid: string | null; exporter: string | null; importer: string | null;
}

export function tradeCasesCsvRows(cases: readonly TradeCaseCsvInput[]): string[][] {
  return [[...TRADE_CASES_CSV_HEADER], ...cases.map((c) => [
    c.reference, c.title, c.exporter ?? "", c.importer ?? "", c.lcNumber ?? "", c.amount ?? "No terms yet", c.currency ?? "", c.expiryDate ?? "",
    String(c.documents), String(c.findings), String(c.openFindings), c.paid ? PAID_LABELS[c.paid as PaidState] ?? c.paid : "", c.createdAt, c.id,
  ])];
}
