/**
 * v4 M2 (B106): "Duplicate payment", a name for one kind of overpayment. The engine's rule does not change: it still
 * decides "Overpaid" (M4.tolerance.overpayment / _beyond_band). This file only tells a finance user that the excess
 * is a second copy of the same payment, which is a different conversation with the customer (a refund of one copy,
 * not "you paid a bit too much").
 *
 * An overpaid invoice is a duplicate payment when, among the final transfers the stored match record attached to it,
 * two or more carry the same network, the same token contract and the same amount, and one of those copies alone pays
 * the invoice within the entity's tolerance band (its provider credit is within the band of the invoice amount).
 *
 * Pure and exact (bigint, no floating point). Token-priced invoices are left as "Overpaid": their credit is in the
 * token, and the rule above is written for invoice-currency credit. When any number needed is missing (no provider
 * record for a copy, no tolerance band because the entity has no policy), the answer is "no": the type stays the
 * engine's own, never guessed.
 */
import { tokenKey } from "./config";

export const OVERPAYMENT_RULES: ReadonlySet<string> = new Set(["M4.tolerance.overpayment", "M4.tolerance.overpayment_beyond_band"]);
/** The exception type id. It contains "overpayment" on purpose: the fix amount is the excess, like any overpayment. */
export const DUPLICATE_PAYMENT_TYPE = "M4.tolerance.overpayment.duplicate";

export interface DuplicateCheckInput {
  ruleId: string | null | undefined;
  ledger: { invoice: { amountMinor: string | null; price?: unknown }; fiatValue?: unknown } | null | undefined;
  /** the stored record's final transfers (chain.transfers) */
  transfers: readonly { network: string; tokenContract: string; amountBaseUnits: string }[];
  /** the stored record's provider records (provider.records) */
  records: readonly { creditedMinor: string; receivedBaseUnits: string }[];
}

const abs = (x: bigint) => (x < 0n ? -x : x);

/** True when the overpaid invoice was paid twice (or more) with identical transfers; `band` is the entity's tolerance in minor units, or null when unknown. */
export function isDuplicatePayment(x: DuplicateCheckInput, band: bigint | null): boolean {
  if (!x.ruleId || !OVERPAYMENT_RULES.has(x.ruleId) || band === null || band < 0n) return false;
  const l = x.ledger;
  if (!l || l.invoice.price || l.fiatValue || l.invoice.amountMinor === null) return false;
  const invoice = BigInt(l.invoice.amountMinor);
  const copies = new Map<string, bigint>();
  for (const t of x.transfers) {
    const key = `${tokenKey(t.network, t.tokenContract)}|${BigInt(t.amountBaseUnits)}`;
    copies.set(key, (copies.get(key) ?? 0n) + 1n);
  }
  for (const [key, n] of copies) {
    if (n < 2n) continue;
    const amount = BigInt(key.slice(key.lastIndexOf("|") + 1));
    // the provider's credit for each copy: every copy needs its own record, or nothing is claimed
    const credits = x.records.filter((r) => BigInt(r.receivedBaseUnits) === amount).map((r) => BigInt(r.creditedMinor));
    if (BigInt(credits.length) < n) continue;
    if (credits.some((c) => abs(c - invoice) <= band)) return true;
  }
  return false;
}
