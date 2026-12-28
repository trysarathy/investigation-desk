import { FIAT_DECIMALS } from "./config";
import { MERCHANT_ACCOUNTS } from "./journal";
import { baseUnitsToDecimal } from "./transactions-csv";
import type { FiatCurrency } from "./types";

export const NET_MOVEMENT_CSV_HEADER = ["entity", "month", "account_code", "account", "currency", "net_debit_positive"] as const;

/**
 * Close > "Net movement by account if every proposal were posted" "Export CSV" (B266): one row per account in the
 * order given (the screen's order), the account code and the screen's account words, and the net as an exact signed
 * decimal in the entity's currency (debit positive, as the table's caption says; never through a float). These are
 * proposals, not postings: nothing here posted to any ledger. Cells are made safe by the caller.
 */
export function netMovementCsvRows(entityId: string, month: string, currency: string, balances: Readonly<Record<string, string>>): string[][] {
  const dp = FIAT_DECIMALS[currency as FiatCurrency] ?? 2;
  const money = (minor: string) => baseUnitsToDecimal(minor, dp);
  return [[...NET_MOVEMENT_CSV_HEADER], ...Object.entries(balances).map(([k, minor]) => [
    entityId, month, k, MERCHANT_ACCOUNTS[k as keyof typeof MERCHANT_ACCOUNTS] ?? k, currency, money(minor),
  ])];
}
