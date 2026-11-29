/**
 * v1 bank accounts: the pure rules shared by the upload service and its tests. A bank account is identified by the
 * last four characters of its number only; a statement's lines must be in the account's currency.
 *
 * Duplicates (founder decision 9, src/server/uploads.ts `bankLineFingerprintBody`): a statement row's fingerprint, and
 * the bank line id made from it, include the upload's bank account, so the same line in two accounts is two lines and
 * again in the same account a duplicate. A row of an upload with NO account (before migration 0039) keeps the old
 * fingerprint (no account) and the old line id; a later re-upload of such a line to ANY account of the entity is still
 * a duplicate (its account was never recorded, so Clearline cannot tell it apart), as is one to the same account made
 * before this change. An identical FILE stays refused for the entity whatever the account (uploads_content_uq).
 * Reconciliation reads a statement's credits in its account's currency (normalise.ts); see bridge.ts.
 */
import type { AppliedRow, MappedValue } from "./mapping";
import type { BankLine as StatementLine } from "./ingest/bank/types";

/** The last four letters or digits of an account number / IBAN, upper case. Nothing longer is ever accepted. */
export const LAST4 = /^[A-Z0-9]{4}$/;

/** "4321", " ab 12 " → "4321", "AB12"; a longer value (a full number) or other characters → null, never truncated. */
export function normaliseLast4(input: string): string | null {
  const v = input.replace(/\s+/g, "").toUpperCase();
  return LAST4.test(v) ? v : null;
}

/** Currencies in a parsed statement other than the account's (sorted, distinct): empty means the statement fits. */
export function otherCurrencies(lines: readonly { currency: string }[], accountCurrency: string): string[] {
  return [...new Set(lines.map((l) => l.currency).filter((c) => c !== accountCurrency))].sort();
}

/**
 * A statement row in another currency than its account's is rejected (code currency_not_bank_account); rows already
 * rejected, and rows without a currency (the mapping reports those), are left as they are.
 */
export function rejectOtherCurrency(rows: AppliedRow[], accountCurrency: string | undefined): AppliedRow[] {
  if (accountCurrency === undefined) return rows;
  return rows.map((r) => (r.status === "rejected" || r.values.currency === undefined || r.values.currency === accountCurrency ? r
    : { ...r, status: "rejected", errors: [...r.errors, { field: "currency", code: "currency_not_bank_account" }] }));
}

/**
 * True when any statement in a parsed file names an account whose letters and digits do not end in the bank account's
 * last four characters (case-insensitive; spaces and punctuation ignored). Only the comparison result leaves here:
 * the file's account number is never stored or logged.
 */
export function statementAccountsNotLast4(statements: readonly { account: string }[], last4: string): boolean {
  const want = last4.toUpperCase();
  return statements.some((s) => !s.account.replace(/[^A-Za-z0-9]/g, "").toUpperCase().endsWith(want));
}

/**
 * ledger-grade: the statements of a file that belong to the upload's bank account. A file naming one account (or none)
 * is returned whole, exactly as before (MT940 and camt.053 are not checked against the last four characters then).
 * A file naming SEVERAL accounts (a camt.053 or MT940 carrying a statement per account, as banks often send) keeps
 * the statements whose account ends in the bank account's last four characters; it is refused when none does
 * ("none") or when that still leaves more than one account ("ambiguous"): a line is never imported into an account
 * nobody chose. `otherAccounts` counts the accounts left out.
 */
export type AccountSelection<S> = { ok: true; statements: S[]; otherAccounts: number } | { ok: false; reason: "none" | "ambiguous"; accounts: number };
export function statementsForAccount<S extends { account: string }>(statements: readonly S[], last4: string): AccountSelection<S> {
  const key = (a: string) => a.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const accounts = new Set(statements.map((s) => key(s.account)));
  if (accounts.size <= 1) return { ok: true, statements: [...statements], otherAccounts: 0 };
  const want = last4.toUpperCase();
  const mine = statements.filter((s) => key(s.account).endsWith(want));
  const kept = new Set(mine.map((s) => key(s.account)));
  if (kept.size === 0) return { ok: false, reason: "none", accounts: accounts.size };
  if (kept.size > 1) return { ok: false, reason: "ambiguous", accounts: accounts.size };
  return { ok: true, statements: mine, otherAccounts: accounts.size - 1 };
}

/**
 * The values of one structured-statement line (MT940, MT942, camt.053, camt.054, BAI2) as an upload row: the same
 * fields a mapped CSV statement gives, with no column mapping. ledger-grade: plus the end-to-end id and structured
 * remittance reference, which are read for matching only and left out of the fingerprint (fingerprintValues).
 */
export function statementRowValues(l: StatementLine): Record<string, MappedValue> {
  const values: Record<string, MappedValue> = { bank_account: l.account, value_date: l.valueDate, amount: l.amountMinor, currency: l.currency, direction: l.direction, reference: l.reference };
  for (const [k, v] of [["booking_date", l.bookingDate], ["counterparty", l.counterparty], ["bank_reference", l.bankReference], ["description", l.narrative],
    ["end_to_end_id", l.endToEndId], ["remittance_ref", l.remittanceRef]] as const) if (v) values[k] = v;
  return values;
}

/**
 * ledger-grade: statement values read for matching only. They are left out of a statement row's fingerprint, so a line
 * imported before they were read keeps its fingerprint (and its bank line id), and a re-upload of it is still a
 * duplicate.
 */
export const NOT_FINGERPRINTED: readonly string[] = ["end_to_end_id", "remittance_ref"];
export function fingerprintValues(values: Record<string, MappedValue>): Record<string, MappedValue> {
  return NOT_FINGERPRINTED.some((k) => k in values) ? Object.fromEntries(Object.entries(values).filter(([k]) => !NOT_FINGERPRINTED.includes(k))) : values;
}
