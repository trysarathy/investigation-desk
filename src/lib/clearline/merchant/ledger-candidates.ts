/**
 * v4 P3 (B101): which invoices read from the accounting system may join matching when a person asks for it. Pure.
 * Only a whole, open, unpaid invoice Clearline does not already know: a part-paid one would show the wrong amount as
 * open, and one whose reference is an order already in matching would list the same receivable twice.
 */
export interface LedgerInvoiceFacts { invoiceNumber: string; orderRef: string | null; totalMinor: bigint; amountDueMinor: bigint | null; amountPaidMinor: bigint | null; status: string; month: string | null }
export type LeftOut = "known" | "not_open" | "part_paid" | "closed_month";
export const LEFT_OUT_TEXT: Record<LeftOut, string> = {
  known: "already here, by its number or its reference", not_open: "a draft, paid, void or for nothing", part_paid: "already part paid", closed_month: "in a closed month",
};

export function sortLedgerInvoices<T extends LedgerInvoiceFacts>(rows: readonly T[], known: ReadonlySet<string>, closedMonths: ReadonlySet<string>): { ready: T[]; left: Partial<Record<LeftOut, number>> } {
  const ready: T[] = [], left: Partial<Record<LeftOut, number>> = {};
  for (const r of rows) {
    const why: LeftOut | null = r.status !== "open" || r.totalMinor <= 0n ? "not_open"
      : known.has(r.invoiceNumber) || (r.orderRef !== null && known.has(r.orderRef)) ? "known"
        : (r.amountPaidMinor ?? 0n) > 0n || (r.amountDueMinor !== null && r.amountDueMinor !== r.totalMinor) ? "part_paid"
          : r.month && closedMonths.has(r.month) ? "closed_month" : null;
    if (why) left[why] = (left[why] ?? 0) + 1; else ready.push(r);
  }
  return { ready, left };
}
