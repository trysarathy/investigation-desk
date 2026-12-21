/**
 * v4 M3b: the Journal screen's pure rules. One table row per debit or credit line of the stored journal proposals, with
 * each entry checked for balance in exact integers. Nothing here posts or changes an entry.
 */
import { MERCHANT_ACCOUNTS } from "./journal";

export type JournalStatus = "proposed" | "approved" | "exported" | "rejected";
export const JOURNAL_STATUS_LABEL: Record<JournalStatus, string> = { proposed: "Proposed", approved: "Approved", exported: "Exported", rejected: "Rejected" };
export const JOURNAL_TABS = ["all", "proposed", "approved", "exported", "rejected"] as const;
export type JournalTab = (typeof JOURNAL_TABS)[number];
export const journalTab = (v: string | null | undefined): JournalTab => ((JOURNAL_TABS as readonly string[]).includes(v ?? "") ? (v as JournalTab) : "all");

export interface JournalEntryLine { side: "debit" | "credit"; account: string; amountMinor: string; orderId: string | null; batchId: string | null; onApproval: string | null }
export interface JournalEntry { id: string; entityId: string; date: string | null; currency: string; status: JournalStatus; memo: string; lines: JournalEntryLine[] }
export interface JournalFilter { entity: string | null; month: string | null }

export const accountName = (a: string): string => (MERCHANT_ACCOUNTS as Record<string, string>)[a] ?? a;

export const filterJournal = (es: readonly JournalEntry[], f: JournalFilter) => es.filter((e) => (!f.entity || e.entityId === f.entity) && (!f.month || e.date?.slice(0, 7) === f.month));
export const inJournalTab = (tab: JournalTab, e: Pick<JournalEntry, "status">) => tab === "all" || e.status === tab;
export const journalTabs = (es: readonly JournalEntry[], current: JournalTab) =>
  JOURNAL_TABS.map((id) => ({ id, label: id === "all" ? "All" : JOURNAL_STATUS_LABEL[id], count: es.filter((e) => inJournalTab(id, e)).length, current: id === current }));

/** Debits less credits of one entry; zero when it balances. */
export const imbalance = (e: Pick<JournalEntry, "lines">): bigint => e.lines.reduce((n, l) => n + (l.side === "debit" ? BigInt(l.amountMinor) : -BigInt(l.amountMinor)), 0n);

/** Debit and credit totals per currency (never added across currencies), and the entries that do not balance. */
export function journalTotals(es: readonly JournalEntry[]): { totals: { currency: string; debit: string; credit: string }[]; unbalanced: string[] } {
  const by = new Map<string, { debit: bigint; credit: bigint }>();
  for (const e of es) {
    const t = by.get(e.currency) ?? { debit: 0n, credit: 0n };
    for (const l of e.lines) t[l.side] += BigInt(l.amountMinor);
    by.set(e.currency, t);
  }
  return { totals: [...by].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, debit: t.debit.toString(), credit: t.credit.toString() })), unbalanced: es.filter((e) => imbalance(e) !== 0n).map((e) => e.id) };
}
