import type { InvoiceState } from "@/lib/clearline/merchant/invoices-view";
import x from "./exceptions-queue.module.css";

/** The status pill tone of an invoice, shared by Invoices and Reports. */
export const INVOICE_TONE: Record<InvoiceState, string> = { open: x.neutral, part_paid: x.review, review: x.review, exception: x.exception, paid: x.matched, paid_difference: x.matched, overpaid: x.review, void: x.neutral };
