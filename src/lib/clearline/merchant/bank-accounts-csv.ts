/** One bank account as Setup > Bank accounts lists it (B260). Only the last four characters are ever stored. */
export interface BankAccountCsvInput {
  entityId: string;
  name: string;
  currency: string;
  last4: string;
  bankName: string;
  bic: string | null;
  status: string;
  createdAt: Date;
  closedAt: Date | null;
}

export const BANK_ACCOUNTS_CSV_HEADER = ["entity_id", "account_name", "currency", "number_last4", "bank", "bic", "status", "added_at_utc", "closed_at_utc"] as const;

/**
 * Setup > Bank accounts "Export CSV" (B260; brief design rules: every table exports). The table's rows in its order
 * (entity, then name), with the screen's words for the status. The number is written as its last four characters only,
 * as stored: Clearline never holds the full account number. Times are UTC ISO. Cells are made safe for a spreadsheet by
 * the caller (draftCell).
 */
export function bankAccountsCsvRows(rows: readonly BankAccountCsvInput[]): string[][] {
  const out: string[][] = [[...BANK_ACCOUNTS_CSV_HEADER]];
  const sorted = [...rows].sort((a, b) => a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const a of sorted) {
    out.push([a.entityId, a.name, a.currency, a.last4, a.bankName, a.bic ?? "", a.status === "closed" ? "Closed" : "Active", a.createdAt.toISOString(), a.closedAt?.toISOString() ?? ""]);
  }
  return out;
}
