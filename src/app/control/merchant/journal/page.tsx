import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/server/authz";
import { journalEntries } from "@/server/journal";
import { merchantMember } from "@/server/merchant-page";
import { JOURNAL_STATUS_LABEL, accountName, filterJournal, inJournalTab, journalTab, journalTabs, journalTotals, type JournalEntry, type JournalStatus } from "@/lib/clearline/merchant/journal-view";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { StaticTable, type StaticColumn, type StaticRow } from "@/components/merchant/StaticTable";
import { Empty, fiat, one, q } from "@/components/merchant/ui";

export const metadata: Metadata = { title: "Journal" };
const PATH = "/control/merchant/journal";
// B367: the table shows one row per debit or credit line, so its count says "lines", not "rows": the title counts
// entries ("362 entries"), and "859 rows" under it read as if the two disagreed
const JOURNAL_LINE = ["line", "lines"] as const;
const TONE: Record<JournalStatus, string> = { proposed: x.neutral, approved: x.matched, exported: x.matched, rejected: x.exception };

const COLUMNS: StaticColumn[] = [
  { id: "date", header: "Date", sortable: true },
  { id: "entry", header: "Entry", sortable: true, hideable: false, rowHeader: true },
  { id: "account", header: "Account", sortable: true, hideable: false },
  { id: "debit", header: "Debit", numeric: true, sortable: true },
  { id: "credit", header: "Credit", numeric: true, sortable: true },
  { id: "invoice", header: "Invoice", sortable: true },
  { id: "status", header: "Status", sortable: true },
  { id: "entity", header: "Entity", sortable: true },
  { id: "batch", header: "Batch", sortable: true, defaultHidden: true },
];
const none = <span className={s.muted}>–</span>;

function lineRows(e: JournalEntry): StaticRow[] {
  return e.lines.map((l, i) => {
    const amount = <span className={x.amount}>{fiat(l.amountMinor, e.currency).replace(e.currency, "").trim()} <span className={x.unit}>{e.currency}</span></span>;
    return {
      key: `${e.id}#${i}`, testId: "journal-line",
      cells: {
        date: <span className={`${s.mono} ${s.muted}`}>{e.date ?? "–"}</span>,
        entry: <span className={s.mono} title={e.memo}>{e.id}</span>,
        account: <>{accountName(l.account)}{l.onApproval ? <span className={x.sub} title={l.onApproval}>only after the write-off or resolution is approved</span> : null}</>,
        debit: l.side === "debit" ? amount : null, credit: l.side === "credit" ? amount : null,
        // B315 (list style of mockup 02: "INV-20481" in plain monospace ink): the invoice number is the line's link without the accent and underline
        invoice: l.orderId ? <a className={`${s.mono} ${x.id}`} href={`/control/merchant/payments/${encodeURIComponent(l.orderId)}`}>{l.orderId}</a> : none,
        status: <span className={`${x.pill} ${TONE[e.status]}`}><span className={x.dot} aria-hidden="true" />{JOURNAL_STATUS_LABEL[e.status]}</span>,
        entity: e.entityId, batch: l.batchId ? <span className={s.mono}>{l.batchId}</span> : none,
      },
      sort: { date: e.date, entry: e.id, account: accountName(l.account), debit: l.side === "debit" ? l.amountMinor : null, credit: l.side === "credit" ? l.amountMinor : null, invoice: l.orderId ?? "", status: JOURNAL_STATUS_LABEL[e.status], entity: e.entityId, batch: l.batchId ?? "" },
    };
  });
}

/** v4 M3b: the double-entry journal, one row per line. In the style of 02-transactions-dark (there is no Journal mockup). Nothing is posted from here. */
export default async function JournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const all = await journalEntries(ctx);
  const f = { entity: one(sp.entity) ?? null, month: one(sp.month) ?? null }, tab = journalTab(one(sp.status));
  const filtered = filterJournal(all, f), shown = filtered.filter((e) => inJournalTab(tab, e)), { totals, unbalanced } = journalTotals(shown);
  const status = tab === "all" ? null : tab, active = !!(f.entity || f.month);
  const months = [...new Set(all.flatMap((e) => (e.date ? [e.date.slice(0, 7)] : [])))].sort().reverse();
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Accounting / Journal</p>
      <div className={m.titleRow}>
        <h1 className={s.title}>Journal <span className={m.titleCount} data-testid="journal-count">{all.length.toLocaleString("en-US")} {all.length === 1 ? "entry" : "entries"}</span></h1>
        {can(ctx.role, "merchant_export") && shown.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/journal-lines${q({ status, ...f })}`} download data-testid="export-journal-csv">Export CSV</a> : null}
      </div>
      <p className={s.small}>Entries Clearline proposes for your books. Nothing is posted from this page; the connection to your accounting system is under <Link href="/control/merchant/ledger">Ledger connection</Link>.</p>
      <nav aria-label="Entries by status" data-testid="journal-tabs">
        <ul className={m.statusTabs}>
          {journalTabs(filtered, tab).map((t) => <li key={t.id}><a href={`${PATH}${q({ status: t.id === "all" ? null : t.id, ...f })}`} aria-current={t.current ? "page" : undefined} data-testid={`journal-tab-${t.id}`}>{t.label} <span className={m.statusTabCount}>{t.count.toLocaleString("en-US")}</span></a></li>)}
        </ul>
      </nav>
      <form className={m.txToolbar} method="get" action={PATH} role="search" aria-label="Filter the journal">
        <div className={m.txChip}><label htmlFor="f-entity">Entity</label>
          <select id="f-entity" name="entity" defaultValue={f.entity ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
        <div className={m.txChip}><label htmlFor="f-month">Month</label>
          <select id="f-month" name="month" defaultValue={f.month ?? ""}><option value="">Any</option>{months.map((v) => <option key={v}>{v}</option>)}</select></div>
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <button type="submit" className={`${s.button} ${m.txApply}`}>Apply filters</button>
        {active ? <a href={`${PATH}${q({ status })}`} className={s.small}>Clear all</a> : null}
      </form>
      {shown.length === 0 ? <Empty>{all.length === 0 ? "No entries yet. They are proposed when payments are reconciled." : active ? "No entry matches these filters." : "Nothing here."}</Empty> : <>
        <StaticTable columns={COLUMNS} rows={shown.flatMap(lineRows)} label="Journal lines" filterLabel="Search the journal" pageSize={50} countNoun={JOURNAL_LINE}
          columnsKey={`clearline:journal:columns:${ctx.orgId}:${ctx.userId}`} />
        <p className={x.foot} data-testid="journal-balance">
          <span>{unbalanced.length ? <strong role="alert">{unbalanced.length} {unbalanced.length === 1 ? "entry does" : "entries do"} not balance: {unbalanced.slice(0, 5).join(", ")}{unbalanced.length > 5 ? "…" : ""}.</strong> : "Every entry balances."} {totals.map((t) => `Debits ${fiat(t.debit, t.currency)}, credits ${fiat(t.credit, t.currency)}`).join(" · ")}.</span>
        </p>
      </>}
    </>
  );
}
