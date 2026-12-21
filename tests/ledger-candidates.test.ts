/** v4 P3 (B101): which invoices from the accounting system may join matching. */
import { expect, it } from "vitest";
import { sortLedgerInvoices, type LedgerInvoiceFacts } from "@/lib/clearline/merchant/ledger-candidates";
import { instantOfLocalDay } from "@/lib/clearline/merchant/local-day";

const inv = (invoiceNumber: string, o: Partial<LedgerInvoiceFacts> = {}): LedgerInvoiceFacts => ({ invoiceNumber, orderRef: null, totalMinor: 100n, amountDueMinor: 100n, amountPaidMinor: 0n, status: "open", month: "2026-11", ...o });

it("takes whole, open, unknown invoices and says why the others are left out", () => {
  const r = sortLedgerInvoices([
    inv("A"), inv("B", { amountDueMinor: null, amountPaidMinor: null }), inv("C", { status: "paid" }), inv("D", { status: "draft" }), inv("E", { totalMinor: 0n, amountDueMinor: 0n }),
    inv("F", { amountDueMinor: 40n, amountPaidMinor: 60n }), inv("G"), inv("H", { orderRef: "ORD-1" }), inv("I", { orderRef: "PO 7" }), inv("J", { month: "2026-10" }),
  ], new Set(["G", "ORD-1"]), new Set(["2026-10"]));
  expect(r.ready.map((x) => x.invoiceNumber)).toEqual(["A", "B", "I"]);
  expect(r.left).toEqual({ not_open: 3, part_paid: 1, known: 2, closed_month: 1 });
});

it("starts a day at the company's own midnight", () => {
  expect(instantOfLocalDay("2026-11-24", 480).toISOString()).toBe("2026-11-23T16:00:00.000Z");
  expect(() => instantOfLocalDay("2026-02-31", 0)).toThrow(RangeError);
});
