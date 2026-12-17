/**
 * v3 Step 3 (master prompt §6.2 rule 5, WOW 2 "split"): one payment that pays several open invoices of the same
 * customer. A bounded subset-sum search over exact minor units (bigint, never floats).
 *
 * It only PROPOSES. Even a unique combination is confirmed by a person before anything closes, and an ambiguous one
 * lists every fitting combination without choosing. It never changes an engine decision.
 *
 * Bounds (stated, tested): at most `maxOpenInvoices` open invoices are searched (beyond that it refuses rather than
 * guesses), combinations of 2 to `maxInvoicesPerCombo` invoices, and the search stops once `maxCombos` fitting
 * combinations are found (then it is ambiguous anyway). Worst case Σ C(20, k) for k ≤ 6 ≈ 60k nodes.
 */
import { fmtFiat } from "./amounts";
import type { FiatCurrency } from "./types";

export const SPLIT_LIMITS = { maxOpenInvoices: 20, maxInvoicesPerCombo: 6, maxCombos: 5 } as const;

export interface SplitInvoice { orderId: string; openMinor: bigint }
export interface SplitCombo { orderIds: string[]; sumMinor: bigint; residualMinor: bigint }
export type SplitStatus = "unique" | "ambiguous" | "none" | "too_many";
export interface SplitProposal { status: SplitStatus; combos: SplitCombo[]; sentence: string }

const abs = (n: bigint): bigint => (n < 0n ? -n : n);

/** residual = payment − sum of the invoices (signed: negative = the payment is short). */
export function proposeSplit(paymentMinor: bigint, invoices: readonly SplitInvoice[], toleranceMinor: bigint, currency: FiatCurrency = "USD"): SplitProposal {
  const open = invoices.filter((i) => i.openMinor > 0n)
    .slice()
    .sort((a, b) => (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0));
  if (open.length > SPLIT_LIMITS.maxOpenInvoices) {
    return { status: "too_many", combos: [], sentence: `This customer has ${open.length} open invoices; Clearline searches splits over at most ${SPLIT_LIMITS.maxOpenInvoices}, so a person picks the invoices.` };
  }
  const combos: SplitCombo[] = [];
  const pick: SplitInvoice[] = [];
  const walk = (start: number, sum: bigint): void => {
    if (combos.length >= SPLIT_LIMITS.maxCombos) return;
    if (pick.length >= 2 && abs(paymentMinor - sum) <= toleranceMinor) {
      combos.push({ orderIds: pick.map((p) => p.orderId), sumMinor: sum, residualMinor: paymentMinor - sum });
    }
    if (pick.length >= SPLIT_LIMITS.maxInvoicesPerCombo) return;
    for (let i = start; i < open.length; i++) {
      const next = sum + open[i].openMinor;
      if (next - paymentMinor > toleranceMinor) continue; // overshoots even after tolerance; amounts are positive
      pick.push(open[i]);
      walk(i + 1, next);
      pick.pop();
    }
  };
  walk(0, 0n);

  if (combos.length === 0) return { status: "none", combos, sentence: "No combination of this customer's open invoices adds up to this payment within your tolerance." };
  if (combos.length === 1) {
    const c = combos[0];
    const res = fmtFiat(abs(c.residualMinor), currency).replace(`${currency} `, "");
    const signedRes = c.residualMinor < 0n ? `−${res}` : c.residualMinor > 0n ? `+${res}` : res;
    return { status: "unique", combos, sentence: `One combination of ${c.orderIds.length} invoices (${c.orderIds.join(", ")}) adds up to this payment, residual ${signedRes}. A person confirms before anything closes.` };
  }
  const more = combos.length >= SPLIT_LIMITS.maxCombos ? " or more" : "";
  return { status: "ambiguous", combos, sentence: `${combos.length}${more} combinations fit this payment, so Clearline does not choose. A remittance note or the customer naming the invoices would decide it.` };
}
