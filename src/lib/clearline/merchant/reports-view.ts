/**
 * v4 M3b: the Reports screen's pure rules, over the same rows as the Invoices screen (invoices-view.ts), so a report can
 * never disagree with the list behind it. Exact bigints in minor units. Money is never added across currencies, and an
 * invoice whose amount or open part the records do not state is counted apart, never taken as zero.
 */
import { inInvoiceTab, type InvoiceRow, type InvoiceState } from "./invoices-view";

export const REPORT_TABS = [["reconciliation", "Reconciliation"], ["aging", "Aging"], ["files", "Evidence and files"]] as const;
export type ReportTab = (typeof REPORT_TABS)[number][0];
export const reportTab = (v: string | null | undefined): ReportTab => REPORT_TABS.find(([id]) => id === v)?.[0] ?? "reconciliation";

/** A calendar day (YYYY-MM-DD) at an entity's fixed UTC offset: the engine's merchant day. */
export const localDay = (iso: string, offsetMinutes: number) => new Date(Date.parse(iso) + offsetMinutes * 60_000).toISOString().slice(0, 10);

/** Settled results first, then what still needs work, then void. */
export const REPORT_STATES: readonly InvoiceState[] = ["paid", "paid_difference", "overpaid", "part_paid", "review", "exception", "open", "void"];

export interface ReportLine { count: number; invoicedMinor: string; settledMinor: string; openMinor: string; unstated: number }
export interface CurrencyReport { currency: string; lines: (ReportLine & { state: InvoiceState })[]; total: ReportLine }

function sum(rows: readonly InvoiceRow[]): ReportLine {
  let invoiced = 0n, open = 0n, unstated = 0;
  for (const r of rows) {
    if (r.state === "void") continue; // a void invoice is owed by nobody: counted, never added
    if (r.amountMinor === null || r.openMinor === null) unstated++;
    else { invoiced += BigInt(r.amountMinor); open += BigInt(r.openMinor); }
  }
  return { count: rows.length, invoicedMinor: invoiced.toString(), settledMinor: (invoiced - open).toString(), openMinor: open.toString(), unstated };
}

/** Every invoice in exactly one result line, per currency; the total line is summed from the invoices, not from the lines. */
export function reconciliationReport(rows: readonly InvoiceRow[]): CurrencyReport[] {
  return [...new Set(rows.map((r) => r.currency))].sort().map((currency) => {
    const mine = rows.filter((r) => r.currency === currency);
    return {
      currency, total: sum(mine),
      lines: REPORT_STATES.flatMap((state) => { const at = mine.filter((r) => r.state === state); return at.length ? [{ state, ...sum(at) }] : []; }),
    };
  });
}

export const AGE_BUCKETS = ["Not yet due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayDiff = (later: string, earlier: string) => Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000);

/**
 * B128: whole days past due on the entity's own calendar (dates only, no clock); 0 or less is not yet due. The due date
 * comes from the same invoice in the accounting system (B127). An invoice with no due date there is taken as due on the
 * day it was issued (due on receipt), and says so (`from: "issued"`); it is never left out or called "not yet due".
 */
export function daysPastDue(row: Pick<InvoiceRow, "issuedAt" | "dueOn">, today: string, offsetMinutes: number): { days: number; from: "due" | "issued" } {
  if (row.dueOn && DAY.test(row.dueOn)) return { days: dayDiff(today, row.dueOn), from: "due" };
  return { days: dayDiff(today, localDay(row.issuedAt, offsetMinutes)), from: "issued" };
}
export const ageBucket = (days: number) => (days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4);

export interface AgingLine { entityId: string; currency: string; count: number; bucketsMinor: string[]; totalMinor: string; unstated: number }
export interface AgedInvoice { row: InvoiceRow; days: number; bucket: number; from: "due" | "issued" }

/**
 * What is still open, by days past due: one line per entity and currency, and the invoices behind them, most overdue
 * first. `offsetOf` gives an entity's fixed UTC offset in minutes, so "today" is each entity's own date.
 */
export function agingReport(rows: readonly InvoiceRow[], now: number, offsetOf: (entityId: string) => number = () => 0): { lines: AgingLine[]; invoices: AgedInvoice[] } {
  const invoices = rows.filter((r) => !inInvoiceTab("paid", r.state) && r.state !== "void")
    .map((row) => {
      const off = offsetOf(row.entityId), { days, from } = daysPastDue(row, localDay(new Date(now).toISOString(), off), off);
      return { row, days, bucket: ageBucket(days), from };
    })
    .sort((a, b) => b.days - a.days || a.row.orderId.localeCompare(b.row.orderId));
  const groups = new Map<string, AgedInvoice[]>();
  for (const i of invoices) { const k = JSON.stringify([i.row.entityId, i.row.currency]); groups.set(k, [...(groups.get(k) ?? []), i]); }
  const lines = [...groups.values()].map((g) => {
    const buckets = AGE_BUCKETS.map(() => 0n);
    let unstated = 0;
    for (const i of g) { if (i.row.openMinor === null) unstated++; else buckets[i.bucket] += BigInt(i.row.openMinor); }
    return { entityId: g[0].row.entityId, currency: g[0].row.currency, count: g.length, bucketsMinor: buckets.map(String), totalMinor: buckets.reduce((a, b) => a + b, 0n).toString(), unstated };
  }).sort((a, b) => a.entityId.localeCompare(b.entityId) || a.currency.localeCompare(b.currency));
  return { lines, invoices };
}

/** The invoices one entity issued in a month (YYYY-MM), by the entity's own calendar. */
export const issuedIn = (rows: readonly InvoiceRow[], entityId: string, month: string, offsetMinutes: number) =>
  rows.filter((r) => r.entityId === entityId && localDay(r.issuedAt, offsetMinutes).startsWith(month));
