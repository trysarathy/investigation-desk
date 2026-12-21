/**
 * v4 M3b: the Invoices screen's pure rules. One row per imported invoice, with a status that comes only from stored
 * facts: the closed match, the approved allocations, the open exception and the status in the invoice file. Nothing is
 * guessed: an amount the records do not state is null, never zero. Exact bigints in minor units.
 */
import { invoicePaidState, type TolerancePolicy } from "./allocations";
import type { FiatCurrency } from "./types";

export type InvoiceState = "open" | "part_paid" | "review" | "exception" | "paid" | "paid_difference" | "overpaid" | "void";
export const INVOICE_STATE_LABEL: Record<InvoiceState, string> = {
  open: "Open", part_paid: "Part paid", review: "Needs review", exception: "Exception", paid: "Paid", paid_difference: "Paid with difference", overpaid: "Overpaid", void: "Void",
};

export const INVOICE_TABS = ["all", "open", "part_paid", "review", "exception", "paid", "void"] as const;
export type InvoiceTab = (typeof INVOICE_TABS)[number];
export const INVOICE_TAB_LABEL: Record<InvoiceTab, string> = { all: "All", open: "Open", part_paid: "Part paid", review: "Needs review", exception: "Exceptions", paid: "Paid", void: "Void" };
export const invoiceTab = (v: string | null | undefined): InvoiceTab => ((INVOICE_TABS as readonly string[]).includes(v ?? "") ? (v as InvoiceTab) : "all");
const TAB_OF: Record<InvoiceState, InvoiceTab> = { open: "open", part_paid: "part_paid", review: "review", exception: "exception", paid: "paid", paid_difference: "paid", overpaid: "paid", void: "void" };
export const inInvoiceTab = (tab: InvoiceTab, s: InvoiceState) => tab === "all" || TAB_OF[s] === tab;

export interface InvoiceFacts {
  /** The status in the invoice file. */
  stored: string;
  /** The stored match's decision; null when no reconciliation has looked at this invoice. */
  decision: string | null;
  /** Null for a token-priced invoice. */
  amountMinor: bigint | null;
  currency: FiatCurrency | null;
  approvedMinor: readonly bigint[];
  policy: TolerancePolicy | null;
}

/**
 * The status, and what is still open. Order: a void invoice stays void; a closed match pays it; then approved
 * allocations; then the invoice file's own word; then a match that waits for a person; otherwise open.
 */
export function invoiceState(f: InvoiceFacts): { state: InvoiceState; openMinor: bigint | null } {
  const zero = f.amountMinor === null ? null : 0n;
  if (f.stored === "void") return { state: "void", openMinor: null };
  if (f.decision === "matched") return { state: "paid", openMinor: zero };
  if (f.decision === "matched_with_difference") return { state: "paid_difference", openMinor: zero };
  if (f.approvedMinor.length && f.amountMinor !== null && f.currency && f.policy) {
    const p = invoicePaidState(f.amountMinor, f.currency, f.approvedMinor, f.policy);
    if (p.status === "paid") return { state: "paid", openMinor: 0n };
    if (p.status === "over_allocated") return { state: "overpaid", openMinor: 0n };
    if (p.status === "part_paid") return { state: "part_paid", openMinor: p.remainingMinor };
  }
  if (f.stored === "paid") return { state: "paid", openMinor: zero };
  if (f.stored === "closed_with_difference") return { state: "paid_difference", openMinor: zero };
  if (f.stored === "overpaid") return { state: "overpaid", openMinor: zero };
  // the file says part paid but not how much: the open amount is unknown
  if (f.stored === "part_paid") return { state: "part_paid", openMinor: null };
  if (f.decision === "exception") return { state: "exception", openMinor: f.amountMinor };
  if (f.decision === "suggested_for_review") return { state: "review", openMinor: f.amountMinor };
  return { state: "open", openMinor: f.amountMinor };
}

export interface InvoiceRow {
  orderId: string; entityId: string; issuedAt: string; currency: string;
  amountMinor: string | null;
  /** Set for a token-priced invoice, in the token's own units. */
  token: { base: string; decimals: number; symbol: string; network: string } | null;
  openMinor: string | null; state: InvoiceState;
  /** True when a payment record exists, so the invoice has a payment page to open. */
  hasPayment: boolean; exceptionId: string | null; network: string | null;
}
export interface InvoiceFilter { entity: string | null; currency: string | null }
export const filterInvoices = (rows: readonly InvoiceRow[], f: InvoiceFilter) => rows.filter((r) => (!f.entity || r.entityId === f.entity) && (!f.currency || r.currency === f.currency));

export const invoiceTabs = (rows: readonly InvoiceRow[], current: InvoiceTab) =>
  INVOICE_TABS.map((id) => ({ id, label: INVOICE_TAB_LABEL[id], count: rows.filter((r) => inInvoiceTab(id, r.state)).length, current: id === current }));

/** What is still open, per currency (never added across currencies), and how many unpaid invoices have no stated amount. */
export function openTotals(rows: readonly InvoiceRow[]): { totals: { currency: string; minor: string }[]; unstated: number } {
  const by = new Map<string, bigint>();
  let unstated = 0;
  for (const r of rows) {
    if (inInvoiceTab("paid", r.state) || r.state === "void") continue;
    if (r.openMinor === null) unstated++;
    else by.set(r.currency, (by.get(r.currency) ?? 0n) + BigInt(r.openMinor));
  }
  return { totals: [...by].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor: minor.toString() })), unstated };
}
