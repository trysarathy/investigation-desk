import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { can } from "@/server/authz";
import { invoicesList } from "@/server/invoices";
import { merchantMember } from "@/server/merchant-page";
import { pageNow } from "@/server/demo-build";
import type { EntitySummary } from "@/server/merchant-ui";
import { INVOICE_STATE_LABEL, type InvoiceRow } from "@/lib/clearline/merchant/invoices-view";
import { AGE_BUCKETS, REPORT_TABS, agingReport, issuedIn, localDay, reconciliationReport, reportTab, type ReportLine } from "@/lib/clearline/merchant/reports-view";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { EntityMonthForm, pickEntityMonth } from "@/components/merchant/EntityMonth";
import { INVOICE_TONE } from "@/components/merchant/invoice-tone";
import { StaticTable, type StaticColumn } from "@/components/merchant/StaticTable";
import { Empty, fiat, one, q } from "@/components/merchant/ui";
import { NoEntity } from "@/components/merchant/no-entity";

export const metadata: Metadata = { title: "Reports" };
const PATH = "/control/merchant/reports";
const none = <span className={s.muted}>–</span>;
const bare = (minor: string, currency: string) => <span className={x.amount}>{fiat(minor, currency).replace(currency, "").trim()}</span>;
const invoices = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "invoice" : "invoices"}`;

/** A bordered table card that scrolls sideways on a phone. */
function Card({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${o.card} ${o.wide}`} aria-labelledby={id}>
      <h2 className={o.hd} id={id}>{title} {note ? <span className={o.r}>{note}</span> : null}</h2>
      <div className={o.scroll} tabIndex={0} role="region" aria-label={`${title}, scrolls sideways`}>{children}</div>
    </section>
  );
}

function Reconciliation({ rows, entity, month }: { rows: InvoiceRow[]; entity: EntitySummary; month: string }) {
  const report = reconciliationReport(issuedIn(rows, entity.id, month, entity.utcOffsetMinutes));
  if (!report.length) return <Empty>No invoice of {entity.id} was issued in {month}.</Empty>;
  return (
    <>
      {report.map((c) => {
        const cells = (l: ReportLine) => <><td className={o.num}>{l.count.toLocaleString("en-US")}</td><td className={o.num}>{bare(l.invoicedMinor, c.currency)}</td><td className={o.num}>{bare(l.settledMinor, c.currency)}</td><td className={o.num}>{bare(l.openMinor, c.currency)}</td><td className={o.num}>{l.unstated || none}</td></>;
        return (
          <Card key={c.currency} id={`rec-${c.currency}`} title={`Invoices issued in ${month}, ${c.currency}`} note={`${entity.name} · by result`}>
            <table className={o.table} data-testid={`reconciliation-${c.currency}`}>
              <thead><tr><th scope="col">Result</th><th scope="col" className={o.num}>Invoices</th><th scope="col" className={o.num}>Invoiced</th><th scope="col" className={o.num}>Settled</th><th scope="col" className={o.num}>Still open</th><th scope="col" className={o.num}>No stated amount</th></tr></thead>
              <tbody>{c.lines.map((l) => <tr key={l.state}><td><span className={`${x.pill} ${INVOICE_TONE[l.state]}`}><span className={x.dot} aria-hidden="true" />{INVOICE_STATE_LABEL[l.state]}</span></td>{cells(l)}</tr>)}</tbody>
              <tfoot><tr data-testid="reconciliation-total"><th scope="row">Total</th>{cells(c.total)}</tr></tfoot>
            </table>
          </Card>
        );
      })}
      <p className={s.small}>Invoiced less settled is what is still open. An invoice in review or under exception counts as fully open until a person approves how to book it. A void invoice is counted but not added. The same month as a checklist: <Link href={`/control/merchant/month-end${q({ entity: entity.id, month })}`}>Close</Link>.</p>
    </>
  );
}

const AGED: StaticColumn[] = [
  { id: "invoice", header: "Invoice", sortable: true, hideable: false, rowHeader: true },
  { id: "entity", header: "Entity", sortable: true },
  { id: "issued", header: "Issued", sortable: true },
  { id: "due", header: "Due", sortable: true },
  { id: "days", header: "Days past due", numeric: true, sortable: true },
  { id: "status", header: "Status", sortable: true },
  { id: "open", header: "Still open", numeric: true, sortable: true },
];

function Aging({ rows, now, entities, columnsKey }: { rows: InvoiceRow[]; now: number; entities: EntitySummary[]; columnsKey: string }) {
  const offset = new Map(entities.map((e) => [e.id, e.utcOffsetMinutes]));
  const { lines, invoices: aged } = agingReport(rows, now, (id) => offset.get(id) ?? 0), noDue = aged.filter((a) => a.from === "issued").length;
  if (!aged.length) return <Empty>Nothing is open.</Empty>;
  return (
    <>
      <Card id="aging-h" title="Still open, by days past due" note="each entity's own calendar">
        <table className={o.table} data-testid="aging-table">
          <thead><tr><th scope="col">Entity</th><th scope="col">Currency</th><th scope="col" className={o.num}>Invoices</th>{AGE_BUCKETS.map((b) => <th key={b} scope="col" className={o.num}>{b}</th>)}<th scope="col" className={o.num}>Total open</th><th scope="col" className={o.num}>No stated amount</th></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={`${l.entityId} ${l.currency}`} data-testid="aging-line"><th scope="row">{l.entityId}</th><td>{l.currency}</td><td className={o.num}>{l.count.toLocaleString("en-US")}</td>
              {l.bucketsMinor.map((b, i) => <td key={AGE_BUCKETS[i]} className={o.num}>{b === "0" ? none : bare(b, l.currency)}</td>)}
              <td className={o.num}><strong>{bare(l.totalMinor, l.currency)}</strong></td><td className={o.num}>{l.unstated || none}</td></tr>
          ))}</tbody>
        </table>
      </Card>
      <p className={s.small} data-testid="aging-due-note">Days past due count from the due date in your accounting system.{noDue ? <> {invoices(noDue)} {noDue === 1 ? "has" : "have"} no due date there, so {noDue === 1 ? "it is" : "they are"} taken as due on the day {noDue === 1 ? "it was" : "they were"} issued.</> : null}</p>
      <h2 className={s.h2}>{invoices(aged.length)} still open</h2>
      <StaticTable columns={AGED} label="Open invoices by days past due" filterLabel="Search open invoices" columnsKey={columnsKey} initialSort={{ id: "days", dir: "desc" }} pageSize={50} rows={aged.map(({ row: r, days, from }) => ({
        key: r.orderId, testId: "aged-invoice",
        cells: {
          // B316 (list style of mockup 02: "INV-20481" in plain monospace ink): an invoice with a payment links to it
          // without the accent and underline, so linked and unlinked numbers look the same (B312's `a.id` rule)
          invoice: r.hasPayment ? <a className={`${s.mono} ${x.id} ${m.invNo}`} href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`}>{r.orderId}</a> : <span className={`${s.mono} ${x.id} ${m.invNo}`}>{r.orderId}</span>,
          entity: r.entityId, issued: <span className={`${s.mono} ${s.muted}`}>{localDay(r.issuedAt, offset.get(r.entityId) ?? 0)}</span>,
          due: from === "due" ? <span className={s.mono}>{r.dueOn}</span> : <span className={s.muted}>No due date</span>,
          days: days > 0 ? <span className={x.late}>{days}</span> : <span className={s.muted}>Not yet due</span>,
          status: <span className={`${x.pill} ${INVOICE_TONE[r.state]}`}><span className={x.dot} aria-hidden="true" />{INVOICE_STATE_LABEL[r.state]}</span>,
          open: r.openMinor === null ? <span className={s.muted}>{r.token ? "Priced in token" : "Not stated"}</span> : <>{bare(r.openMinor, r.currency)} <span className={x.unit}>{r.currency}</span></>,
        },
        sort: { invoice: r.orderId, entity: r.entityId, issued: r.issuedAt, due: r.dueOn ?? "", days, status: INVOICE_STATE_LABEL[r.state], open: r.openMinor },
      }))} />
    </>
  );
}

function Files({ entity, month }: { entity: EntitySummary; month: string }) {
  const scope = { entity: entity.id, month }, api = "/api/control/merchant";
  const file = (path: string, format: string) => `${api}/${path}${q({ ...scope, format })}`;
  const rows: { name: string; what: string; links: [string, string][] }[] = [
    { name: "Evidence pack", what: "Every payment of the month with its chain proof, provider record, bank line, approvals and audit trail.", links: [["PDF", file("evidence", "pdf")], ["CSV", file("evidence", "csv")], ["JSON", file("evidence", "json")], ["Signed ZIP", file("evidence", "signed")]] },
    { name: "Month-end pack", what: "Batch bridges, receivables, exceptions by age, write-offs, journals and cross-section checks.", links: [["PDF", file("exports/month-end", "pdf")], ["Excel", file("exports/month-end", "xlsx")], ["CSV", file("exports/month-end", "csv")], ["ZIP", file("exports/month-end", "zip")], ["Signed ZIP", file("exports/month-end", "signed")]] },
  ];
  return (
    <>
      <Card id="files-h" title={`Files for ${month}`} note={entity.name}>
        <table className={o.table} data-testid="report-files">
          <thead><tr><th scope="col">Report</th><th scope="col">What it holds</th><th scope="col">Download</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td className={`${o.muted} ${o.words}`}>{r.what}</td><td><span className={o.links}>{r.links.map(([label, href]) => <a key={label} href={href} download aria-label={`${r.name}, ${label}`}>{label}</a>)}</span></td></tr>)}</tbody>
        </table>
      </Card>
      <p className={s.small}>Each download is written to the audit log with its SHA-256. Check a signed pack on <a href="/control/verify">Verify a pack</a>. Auditor access and the audit log&rsquo;s own check are under <Link href={`/control/merchant/evidence${q(scope)}`}>Evidence</Link>; draft journal files are under <Link href={`/control/merchant/accounting${q(scope)}`}>Accounting export</Link>.</p>
    </>
  );
}

/** v4 M3b: the reconciliation report, aging and the evidence files in one place. In the style of 02-transactions-dark (there is no Reports mockup). Read-only. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const tab = reportTab(one(sp.tab)), pick = pickEntityMonth(shell.entities, one(sp.entity), one(sp.month)), mayExport = can(ctx.role, "merchant_export");
  const scope = { entity: one(sp.entity) ? pick?.entity.id : null, month: one(sp.month) ? pick?.month : null };
  const all = tab === "files" || !pick ? [] : await invoicesList(ctx);
  const aged = scope.entity ? all.filter((r) => r.entityId === scope.entity) : all;
  const csvHref = !mayExport || !pick || tab === "files" ? null : `/api/control/merchant/exports/reports${q(tab === "aging" ? { report: tab, entity: scope.entity } : { report: tab, entity: pick.entity.id, month: pick.month })}`;
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Accounting / Reports</p>
      <div className={m.titleRow}>
        <h1 className={s.title}>Reports</h1>
        {csvHref ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={csvHref} download data-testid="export-report-csv">Export CSV</a> : null}
      </div>
      <nav aria-label="Reports" data-testid="report-tabs">
        <ul className={m.statusTabs}>{REPORT_TABS.map(([id, label]) => <li key={id}><a href={`${PATH}${q({ tab: id === "reconciliation" ? null : id, ...scope })}`} aria-current={id === tab ? "page" : undefined} data-testid={`report-tab-${id}`}>{label}</a></li>)}</ul>
      </nav>
      {!pick ? <NoEntity role={ctx.role} /> : tab === "aging" ? <>
        <form className={m.txToolbar} method="get" action={PATH} role="search" aria-label="Filter the aging report">
          <input type="hidden" name="tab" value="aging" />
          <div className={m.txChip}><label htmlFor="f-entity">Entity</label>
            <select id="f-entity" name="entity" defaultValue={scope.entity ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
          <button type="submit" className={`${s.button} ${m.txApply}`}>Apply filters</button>
        </form>
        <Aging rows={aged} now={pageNow(shell.dataMode)} entities={shell.entities} columnsKey={`clearline:aging:columns:${ctx.orgId}:${ctx.userId}`} />
      </> : <>
        {tab === "files" && !mayExport ? null : <EntityMonthForm action={PATH} entities={shell.entities} entity={pick.entity} month={pick.month} label="Entity and month for the report" hidden={tab === "files" ? { tab } : undefined} />}
        {tab === "files" ? mayExport ? <Files entity={pick.entity} month={pick.month} /> : <p className={s.small} data-testid="export-not-allowed">Evidence packs and month-end files are downloaded by Finance, an Approver or an Admin.</p>
          : <Reconciliation rows={all} entity={pick.entity} month={pick.month} />}
      </>}
    </>
  );
}
