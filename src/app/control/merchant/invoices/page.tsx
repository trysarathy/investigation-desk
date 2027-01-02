import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { can } from "@/server/authz";
import { pageNow } from "@/server/demo-build";
import { invoicesList } from "@/server/invoices";
import { ledgerInvoicesToMatch } from "@/server/ledger-matching";
import { LEFT_OUT_TEXT, type LeftOut } from "@/lib/clearline/merchant/ledger-candidates";
import { FlashMessage } from "@/components/control/forms";
import { AddLedgerInvoices } from "@/components/merchant/ledger-invoices";
import { merchantMember } from "@/server/merchant-page";
import { INVOICE_STATE_LABEL, dueState, dueWords, filterInvoices, inInvoiceTab, invoiceTab, invoiceTabs, openTotals, type InvoiceRow } from "@/lib/clearline/merchant/invoices-view";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { ChainBadge, networkName } from "@/components/merchant/chain-token";
import { INVOICE_TONE } from "@/components/merchant/invoice-tone";
import { StaticTable, type StaticColumn, type StaticRow } from "@/components/merchant/StaticTable";
import { Empty, age, fiat, one, q, token } from "@/components/merchant/ui";
import { PhoneFilters } from "@/components/merchant/PhoneFilters";

export const metadata: Metadata = { title: "Invoices" };
const PATH = "/control/merchant/invoices";
const COLUMNS_SLOT = "invoices-columns-slot";
const SEARCH_SLOT = "invoices-search-slot";

const COLUMNS: StaticColumn[] = [
  { id: "invoice", header: "Invoice", sortable: true, hideable: false, rowHeader: true },
  { id: "customer", header: "Customer", sortable: true, className: m.fitCell },
  { id: "entity", header: "Entity", sortable: true },
  { id: "issued", header: "Issued", sortable: true },
  { id: "due", header: "Due", sortable: true },
  { id: "chain", header: "Chain", sortable: true },
  { id: "amount", header: "Amount", numeric: true, sortable: true },
  { id: "open", header: "Still open", numeric: true, sortable: true },
  { id: "status", header: "Status", sortable: true },
  { id: "age", header: "Age", sortable: true },
  { id: "next", header: "Next", hideable: false, className: m.fitCell },
];
const settled = (r: InvoiceRow) => inInvoiceTab("paid", r.state) || r.state === "void";
const none = <span className={s.muted}>–</span>;

function Money({ minor, currency }: { minor: string; currency: string }) {
  return <span className={x.amount}>{fiat(minor, currency).replace(currency, "").trim()} <span className={x.unit}>{currency}</span></span>;
}

function row(r: InvoiceRow, now: number, offsetMinutes: number): StaticRow {
  const id = encodeURIComponent(r.orderId), sr = <span className={o.sr}> {r.orderId}</span>;
  const localDay = (ms: number) => new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 10);
  const due = dueState(r.dueOn, r.state, localDay(now));
  // B314 (02-transactions-dark list style, one line a row): the next step ("Open exception") stays on one line
  const next: ReactNode = r.exceptionId && !settled(r) ? <a className={m.oneLine} href={`/control/merchant/exceptions/${encodeURIComponent(r.exceptionId)}`}>Open exception{sr}</a>
    : r.state === "review" ? <a className={m.oneLine} href={`/control/merchant/payments/${id}`}>Review{sr}</a>
      : r.state === "open" || r.state === "part_paid" ? <Link className={m.oneLine} href="/control/merchant/reconciliation">Find payment{sr}</Link> : none;
  return {
    key: r.orderId, testId: "invoice-row",
    cells: {
      // B314 (mockup 02: "INV-20481" in plain monospace ink): the invoice number is the row's link without the accent and underline
      invoice: r.hasPayment ? <a className={`${s.mono} ${m.inkId} ${m.invNo}`} href={`/control/merchant/payments/${id}`}>{r.orderId}</a> : <span className={`${s.mono} ${m.invNo}`}>{r.orderId}</span>,
      // B314 (mockup 02: "Lumen Retail" on one line): a customer stays on one line; a longer name ends in "…", whole on hover.
      // B335 (mockup 02 shows the customer whole): Invoices gives the name more room than Transactions, so the demo's names fit
      customer: r.customer ? <span className={`${m.txName} ${m.custName}`} title={r.customer} data-testid="invoice-customer">{r.customer}</span> : none,
      entity: r.entityId,
      issued: <span className={`${s.mono} ${s.muted}`}>{localDay(Date.parse(r.issuedAt))}</span>,
      due: r.dueOn ? <span data-testid="invoice-due"><span className={`${s.mono} ${s.muted}`}>{r.dueOn}</span>{due ? <span className={`${x.sub} ${due.overdue ? x.late : ""}`}>{dueWords(due)}</span> : null}</span> : none,
      chain: r.network ? <ChainBadge network={r.network} /> : none,
      amount: r.token ? <span className={x.amount}>{token(r.token.base, r.token.decimals, "").trim()} <span className={x.unit}>{r.token.symbol}</span></span> : r.amountMinor ? <Money minor={r.amountMinor} currency={r.currency} /> : none,
      open: r.state === "void" ? none : r.openMinor !== null ? <Money minor={r.openMinor} currency={r.currency} /> : settled(r) ? none : <span className={s.muted}>{r.token ? "Priced in token" : "Not stated"}</span>,
      status: <span className={`${x.pill} ${INVOICE_TONE[r.state]}`} data-testid="invoice-status"><span className={x.dot} aria-hidden="true" />{INVOICE_STATE_LABEL[r.state]}</span>,
      age: settled(r) ? none : <span className={x.age}>{age(r.issuedAt, now)}</span>,
      next,
    },
    sort: { invoice: r.orderId, customer: r.customer, entity: r.entityId, issued: r.issuedAt, due: r.dueOn, chain: r.network ? networkName(r.network) : "", amount: r.amountMinor, open: r.openMinor, status: INVOICE_STATE_LABEL[r.state], age: settled(r) ? null : now - Date.parse(r.issuedAt) },
  };
}

/** v4 M3b: every imported invoice, what is still open on it and where to go next. In the style of 02-transactions-dark (there is no Invoices mockup). */
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const [all, fromLedger] = [await invoicesList(ctx), await ledgerInvoicesToMatch(ctx)];
  const f = { entity: one(sp.entity) ?? null, currency: one(sp.currency) ?? null }, tab = invoiceTab(one(sp.status));
  const filtered = filterInvoices(all, f), rows = filtered.filter((r) => inInvoiceTab(tab, r.state)), open = openTotals(filtered);
  const status = tab === "all" ? null : tab, active = !!(f.entity || f.currency), now = pageNow(shell.dataMode);
  const offset = new Map(shell.entities.map((e) => [e.id, e.utcOffsetMinutes]));
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Workspace / Invoices</p>
      <div className={m.titleRow}>
        <h1 className={s.title}>Invoices <span className={m.titleCount} data-testid="invoices-count">{all.length.toLocaleString("en-US")}</span></h1>
        {can(ctx.role, "merchant_export") && rows.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/invoices${q({ status, ...f })}`} download data-testid="export-invoices-csv">Export CSV</a> : null}
      </div>
      {shell.entities.map((e) => <FlashMessage key={e.id} flashKey={`ledger-invoices:${e.id}`} />)}
      {fromLedger.map((l) => (
        <section key={l.entityId} className={s.panel} aria-label={`Invoices from your accounting system, ${l.entityId}`} data-testid="ledger-invoices">
          <p>{shell.entities.find((e) => e.id === l.entityId)?.name ?? l.entityId}: <strong>{l.ready} open invoice{l.ready === 1 ? "" : "s"} from your accounting system {l.ready === 1 ? "is" : "are"} not matched to payments yet</strong>.</p>
          {Object.keys(l.left).length ? <p className={s.small}>Left out: {(Object.entries(l.left) as [LeftOut, number][]).map(([k, n]) => `${n} ${LEFT_OUT_TEXT[k]}`).join("; ")}.</p> : null}
          <p className={s.small}>If you also upload an orders file, upload it first, so no invoice is listed twice. Nothing is written to your accounting system.</p>
          {can(ctx.role, "merchant_upload") ? <AddLedgerInvoices entityId={l.entityId} count={l.ready} /> : <p className={s.small}>Payment Operations or Finance can add them.</p>}
        </section>
      ))}
      <nav aria-label="Invoices by status" data-testid="invoice-tabs">
        <ul className={m.statusTabs}>
          {invoiceTabs(filtered, tab).map((t) => <li key={t.id}><a href={`${PATH}${q({ status: t.id === "all" ? null : t.id, ...f })}`} aria-current={t.current ? "page" : undefined} data-testid={`invoice-tab-${t.id}`}>{t.label} <span className={m.statusTabCount}>{t.count.toLocaleString("en-US")}</span></a></li>)}
        </ul>
      </nav>
      {/* B334 (mockup 02: the filters at the left and "Columns" at the right of one row): the same layout as Transactions
          (B227) and Exceptions (B333); wraps on a phone */}
      {/* B365: on a phone the Entity and Currency pills fold behind one "Filters" button, as Exceptions (B363); the search
          box and Columns stay */}
      <PhoneFilters formId="invoices-filters" active={[f.entity, f.currency].filter(Boolean).length} testId="invoices-toolbar-row">
      {/* B349 (mockup 02: the search box opens the filter row, as Exceptions B348): the table puts its search box here,
          outside the GET form so Enter in it never submits the filters; empty while no table is shown */}
      <div id={SEARCH_SLOT} className={m.txSearchSlot} data-testid="invoices-search-slot" />
      {/* a plain GET form, so it works without JavaScript; the tabs keep these filters */}
      <form id="invoices-filters" className={m.txToolbar} method="get" action={PATH} role="search" aria-label="Filter invoices" data-testid="invoices-filters">
        <div className={m.txChip}><label htmlFor="f-entity">Entity</label>
          <select id="f-entity" name="entity" defaultValue={f.entity ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
        <div className={m.txChip}><label htmlFor="f-currency">Currency</label>
          <select id="f-currency" name="currency" defaultValue={f.currency ?? ""}><option value="">Any</option>{[...new Set(all.map((r) => r.currency))].sort().map((c) => <option key={c}>{c}</option>)}</select></div>
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <button type="submit" className={`${s.button} ${m.txApply}`}>Apply filters</button>
        {active ? <a href={`${PATH}${q({ status })}`} className={s.small}>Clear all</a> : null}
      </form>
      <div className={m.txViewCols} data-testid="invoices-view-columns">
        {/* the table's Columns menu is placed here (B334); empty while no table is shown */}
        <div id={COLUMNS_SLOT} className={m.txColumnsSlot} />
      </div>
      </PhoneFilters>
      {rows.length === 0 ? <Empty>{all.length === 0 ? <>No invoices yet. {can(ctx.role, "merchant_upload") ? <Link href="/control/merchant/uploads">Upload an invoice file</Link> : "They appear once an invoice file is uploaded."}</> : active ? "No invoice matches these filters." : "Nothing here."}</Empty> : (
        <>
        {rows.some((r) => r.customer || r.dueOn) ? null : <p className={s.small} data-testid="invoices-due-note">Customer and due date come from your accounting system: they appear once its invoices are read in (Getting started, or Uploads).</p>}
        <div className={m.invTable}>
        <StaticTable columns={COLUMNS} rows={rows.map((r) => row(r, now, offset.get(r.entityId) ?? 0))} label="Invoices" filterLabel="Search invoices" pageSize={50}
          columnsSlotId={COLUMNS_SLOT} searchSlotId={SEARCH_SLOT} columnsKey={`clearline:invoices:columns:${ctx.orgId}:${ctx.userId}`} />
        </div>
        </>
      )}
      <p className={x.foot} data-testid="invoices-open-total">
        <span>Still open: {open.totals.length ? open.totals.map((t) => fiat(t.minor, t.currency)).join(" · ") : "nothing"}.{open.unstated ? ` ${open.unstated} unpaid without an amount in your currency (not in the total).` : ""} A payment that sits in an exception or a review is not deducted until a person closes it.</span>
      </p>
    </>
  );
}
