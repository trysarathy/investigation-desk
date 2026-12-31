/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every page is a full load rendered on the server from the database (as in rc5 Control) */
import type { Metadata } from "next";
import { DIFFERENCE_TYPES } from "@/server/db/merchant-schema";
import { PaymentFilters, merchantPaymentsPage } from "@/server/merchant";
import { batchIds, dataAsOf, partsSummaryOf, receivingWallets } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import { pageContext } from "@/server/control-page";
import { pageItems, shownRange } from "@/lib/clearline/merchant/page-numbers";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import { Empty, differenceLabel, one } from "@/components/merchant/ui";
import { PaymentsTable } from "@/components/merchant/payments-table";
import { TxPanel } from "@/components/merchant/tx-panel";
import { txPanelHref, txTabOf } from "@/lib/clearline/merchant/tx-panel";
import { paymentChainChecks } from "@/server/chain-checks";
import { paymentTabs } from "@/lib/clearline/merchant/payment-tabs";
import { SavedViews } from "@/components/merchant/saved-views";
import { PhoneFilters } from "@/components/merchant/PhoneFilters";
import { can } from "@/server/authz";
import { CHAIN_OPTIONS, TOKEN_OPTIONS, filterChips, moreFiltersActive } from "@/lib/clearline/merchant/tx-toolbar";
import { periodLabel, sameAddress, walletOptions } from "@/lib/clearline/merchant/tx-wallet-period";
import { NETWORK_READ_SPECS } from "@/lib/clearline/merchant/chain/networks";
import { invoiceCustomers } from "@/server/payment-payers";
import { fromNamesPayer, mayNamePayer } from "@/lib/clearline/merchant/tx-from";
import { runMatchingHref } from "@/lib/clearline/merchant/run-matching-link";

/** B227: where the payments table puts its Columns menu, at the right of the filter row. */
const COLUMNS_SLOT = "tx-columns-slot";

export const metadata: Metadata = { title: "Transactions" };

const num = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined);
/** Rows per page: the list is paged so a month of payments loads quickly; filters and the count cover every payment. */
const PAGE = 100;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // the payments scan starts at once, beside the page shell (the shell's dataAsOf, the age reference, is awaited only
  // where ages are needed); the access checks below still run before anything is shown
  const member = merchantMember();
  // v4 M3b: `open` / `tab` belong to the detail panel; every list link below is built without them
  const { open: openQ, tab: tabQ, ...sp } = await searchParams;
  const openOrder = one(openQ)?.slice(0, 200);
  const f = PaymentFilters.safeParse({
    entityId: one(sp.entity), result: one(sp.result), differenceType: one(sp.difference), network: one(sp.network), token: one(sp.token), batchId: one(sp.batch),
    minAgeDays: num(one(sp.minAge)), maxAgeDays: num(one(sp.maxAge)), search: one(sp.search), pending: one(sp.pending) === "1" ? true : undefined,
    wallet: one(sp.wallet) || undefined, dateFrom: one(sp.dateFrom) || undefined, dateTo: one(sp.dateTo) || undefined,
  });
  const orders = (one(sp.orders) ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200);
  const asOfLater = member.then((r) => dataAsOf(r.shell.entities));
  // only the page shown is computed in full (its records, deposit addresses and record summaries); the filters and
  // the counts still cover every payment
  const pgP = pageContext().then((c) => merchantPaymentsPage(c, f.success ? f.data : {}, { orders, page: num(one(sp.page)) ?? 1, pageSize: PAGE, ...(f.success ? { asOfLater } : {}) }));
  pgP.catch(() => undefined);
  const { ctx, shell } = await member;
  const asOf = dataAsOf(shell.entities);
  const filters = f.success ? { ...f.data, ...(asOf ? { asOf } : {}) } : {};
  const [pg, batches, wallets] = await Promise.all([pgP, batchIds(ctx), receivingWallets(ctx)]);
  const active = Object.values(filters).some((v) => v !== undefined && v !== asOf) || orders.length > 0;
  const { pages, pageNo } = pg;
  const total = pg.total, shownCount = pg.shown;
  // feat/chain-live: a payment whose chain check is queued or running shows "Checking chain…" (its verdict updates after)
  const [checks, customers] = await Promise.all([paymentChainChecks(ctx, pg.rows.map((r) => r.orderId)),
    // B224 (mockup 02 "From: Lumen Retail"): the invoices' customers, named only on matched rows
    invoiceCustomers(ctx, pg.rows.filter((r) => mayNamePayer(r.decision)).map((r) => r.orderId))]);
  const checkOf = (orderId: string) => { const c = checks.get(orderId); return !c ? null : c.status === "queued" || c.status === "running" ? "checking" as const : c.status === "failed" ? "failed" as const : null; };
  const visible = pg.rows.map((r, i) => ({ ...r, parts: partsSummaryOf(pg.records[i]), chainCheck: checkOf(r.orderId), payer: fromNamesPayer(customers.get(r.orderId), r.decision) }));
  // v4 M3b (mockup 02-transactions): status tabs; each keeps the other filters and replaces the status (result / pending)
  const tabs = paymentTabs(pg.tabCounts, { result: f.success ? f.data.result : undefined, pending: f.success ? f.data.pending : undefined });
  const tabHref = (params: { result?: string; pending?: string }) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) { const x = one(v); if (x && k !== "page" && k !== "result" && k !== "pending") u.set(k, x); }
    for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
    const qs = u.toString();
    return `/control/merchant/payments${qs ? `?${qs}` : ""}`;
  };
  // v4 M3b "Export CSV": the same filters as the page (every matching payment, not only this page); exports are for
  // Finance, an Approver or an Admin (merchant_export), so the link is shown only to them
  const exportHref = (() => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) { const x = one(v); if (x && k !== "page") u.set(k, x); }
    const qs = u.toString();
    return `/api/control/merchant/exports/transactions${qs ? `?${qs}` : ""}`;
  })();
  const canExport = can(ctx.role, "merchant_export");
  // B225 (mockup 02 "Run matching"): to the Runs page, only for those who may run
  const runHref = runMatchingHref(can(ctx.role, "merchant_reconcile"), shell.entities.map((e) => e.id));
  const flat: Record<string, string | undefined> = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, one(v)]));
  const moreCount = moreFiltersActive(flat);
  // v4 M3b Wallet pill: the organisation's active receiving wallets by name (entity_wallets), each address once
  const walletOpts = walletOptions(wallets, (n) => NETWORK_READ_SPECS[n as keyof typeof NETWORK_READ_SPECS]?.name ?? n);
  const walletLabel = (a: string) => walletOpts.find((o) => sameAddress(o.address, a))?.label;
  const datesSet = !!(flat.dateFrom || flat.dateTo);
  const chips = filterChips(flat, { differenceLabel, walletLabel });
  // "Clear all" drops the toolbar filters and keeps the tab the user is on
  const clearHref = `/control/merchant/payments${flat.result ? `?result=${encodeURIComponent(flat.result)}` : f.success && f.data.pending ? "?pending=1" : ""}`;
  const pageHref = (n: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) { const x = one(v); if (x && k !== "page") u.set(k, x); }
    if (n > 1) u.set("page", String(n));
    const qs = u.toString();
    return `/control/merchant/payments${qs ? `?${qs}` : ""}`;
  };

  const countLine = <p className={`${s.small} ${m.txCountLine}`} role="status" data-testid="payments-count">{shownCount} of {total} payments{orders.length ? ` (the ${orders.length} payments behind one bridge line)` : ""}. Age is measured from the latest data ({asOf ? asOf.slice(0, 10) : "none"}){shell.dataMode !== "sample" ? "." : ", so illustrative data ages the same way every day."}</p>;
  const list = (
    <>
      <p className={o.crumb} data-testid="crumb">Workspace / Transactions</p>
      <div className={m.titleRow}>
        {/* v4 M3b (mockup 02-transactions): "Transactions" with the number of payments that pass the filters (every tab) */}
        <h1 className={s.title} aria-describedby="transactions-about">Transactions <span className={m.titleCount} data-testid="transactions-count">{total.toLocaleString("en-US")}</span></h1>
        {(canExport && shownCount > 0) || runHref ? (
          <div className={m.titleActions}>
            {canExport && shownCount > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={exportHref} download data-testid="transactions-export-csv">Export CSV</a> : null}
            {runHref ? <a className={`${s.button} ${m.exportLink} ${m.runLink}`} href={runHref} data-testid="transactions-run-matching">Run matching</a> : null}
          </div>
        ) : null}
      </div>
      {/* B356 (mockup 02-transactions: the status tabs sit right under the title, with no paragraph between): the
          explanation stays for screen readers as the heading's description, out of sight */}
      <p id="transactions-about" className={m.srOnly} data-testid="transactions-about">Every payment with its five records kept apart: what the chain shows, what the provider claims, what the bank shows, what the ledger owes, and Clearline&rsquo;s explanation.</p>
      <nav aria-label="Payments by status" data-testid="payment-tabs">
        <ul className={m.statusTabs}>
          {tabs.map((t) => (
            <li key={t.id}><a href={tabHref(t.params)} aria-current={t.current ? "page" : undefined} data-testid={`payment-tab-${t.id}`}>
              {t.label} <span className={m.statusTabCount}>{t.count.toLocaleString("en-US")}</span></a></li>
          ))}
        </ul>
      </nav>
      {/* B227 (mockup 02): one row: the filters at the left, "View: Default" and "Columns" at the right; wraps on a phone */}
      {/* B364 (as B363 for Exceptions): on a phone the pills fold behind one "Filters" button; the search box stays first */}
      <PhoneFilters formId="tx-filters" active={chips.filter((c) => c.key !== "search").length} testId="tx-toolbar-row" keepSearch>
      {/* v4 M3b (mockup 02-transactions): one compact toolbar row (search, Chain, Token, "+ Filter"), then the active
          filters as removable chips; plain GET form, so it works without JavaScript */}
      <form id="tx-filters" className={m.txToolbar} method="get" action="/control/merchant/payments" role="search" aria-label="Filter payments" data-testid="tx-toolbar">
        <div className={m.txSearch}><label className={m.srOnly} htmlFor="f-search">Search invoice, tx hash, deposit address or customer</label>
          {/* B350 (mockup 02): the one search box; it also finds the customer the From column names. B353: the mockup's full hint, now that the pills fit their choice */}
          <input className={s.input} id="f-search" name="search" type="search" maxLength={200} placeholder="Hash, address, counterparty, invoice" defaultValue={one(sp.search) ?? ""} /></div>
        <div className={m.txChip}><label htmlFor="f-network">Chain</label>
          <select id="f-network" name="network" defaultValue={one(sp.network) ?? ""}><option value="">Any</option>{CHAIN_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={m.txChip}><label htmlFor="f-token">Token</label>
          <select id="f-token" name="token" defaultValue={one(sp.token) ?? ""}><option value="">Any</option>{TOKEN_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={m.txChip}><label htmlFor="f-wallet">Wallet</label>
          <select id="f-wallet" name="wallet" defaultValue={one(sp.wallet) ?? ""} data-testid="tx-wallet"><option value="">Any</option>
            {walletOpts.map((w) => <option key={w.address} value={w.address}>{w.label}</option>)}
            {/* a wallet from an old link that is no longer active stays selectable, so the filter shown is the one applied */}
            {flat.wallet && !walletLabel(flat.wallet) ? <option value={flat.wallet}>{flat.wallet}</option> : null}</select></div>
        {/* v4 M3b date pill ("1 Nov – 1 Dec"): the entity's local day of the transfer, both ends included */}
        <details className={`${m.txMore} ${m.txDates}`} data-testid="tx-dates">
          <summary aria-label={`Dates: ${periodLabel(flat.dateFrom, flat.dateTo)}`}>{periodLabel(flat.dateFrom, flat.dateTo)}{datesSet ? null : " ▾"}</summary>
          <div className={m.txMorePanel}>
            <div className={s.field}><label className={s.label} htmlFor="f-from">Received from</label>
              <input className={s.input} id="f-from" name="dateFrom" type="date" defaultValue={flat.dateFrom ?? ""} /></div>
            <div className={s.field}><label className={s.label} htmlFor="f-to">Received to</label>
              <input className={s.input} id="f-to" name="dateTo" type="date" defaultValue={flat.dateTo ?? ""} /></div>
            <p className={s.small}>Days are each entity&rsquo;s local day; both ends included.</p>
          </div>
        </details>
        <details className={m.txMore} open={moreCount > 0 || undefined} data-testid="tx-more-filters">
          <summary>+ Filter{moreCount > 0 ? <span className={m.statusTabCount}> {moreCount}</span> : null}</summary>
          <div className={m.txMorePanel}>
            <div className={s.field}><label className={s.label} htmlFor="f-entity">Entity</label>
              <select className={s.select} id="f-entity" name="entity" defaultValue={one(sp.entity) ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
            <div className={s.field}><label className={s.label} htmlFor="f-diff">Difference type</label>
              <select className={s.select} id="f-diff" name="difference" defaultValue={one(sp.difference) ?? ""}><option value="">Any</option>{DIFFERENCE_TYPES.map((v) => <option key={v} value={v}>{differenceLabel(v)}</option>)}</select></div>
            <div className={s.field}><label className={s.label} htmlFor="f-batch">Settlement batch</label>
              <select className={s.select} id="f-batch" name="batch" defaultValue={one(sp.batch) ?? ""}><option value="">Any</option>{batches.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
            <div className={s.field}><label className={s.label} htmlFor="f-min">Age at least (days)</label>
              <input className={s.input} id="f-min" name="minAge" inputMode="numeric" pattern="[0-9]*" defaultValue={one(sp.minAge) ?? ""} /></div>
            <div className={s.field}><label className={s.label} htmlFor="f-max">Age at most (days)</label>
              <input className={s.input} id="f-max" name="maxAge" inputMode="numeric" pattern="[0-9]*" defaultValue={one(sp.maxAge) ?? ""} /></div>
          </div>
        </details>
        {/* the status tabs set result / pending; the toolbar keeps them */}
        {one(sp.result) ? <input type="hidden" name="result" value={one(sp.result)} /> : null}
        {f.success && f.data.pending ? <input type="hidden" name="pending" value="1" /> : null}
        <button type="submit" className={`${s.button} ${m.txApply}`}>Apply filters</button>
      </form>
      <div className={m.txViewCols} data-testid="tx-view-columns">
        {/* v4 M3b (mockup 02-transactions "View: Default"): built-in and own filter sets, kept in this browser only (B136);
            outside the toolbar form because it holds its own small form */}
        <SavedViews screen="transactions" path="/control/merchant/payments" storageKey={`clearline:transactions:views:${ctx.orgId}:${ctx.userId}`}
          query={new URLSearchParams(Object.entries(flat).filter((e): e is [string, string] => !!e[1])).toString()} />
        {/* the table's Columns menu is placed here (B227); empty while no table is shown */}
        <div id={COLUMNS_SLOT} className={m.txColumnsSlot} />
      </div>
      </PhoneFilters>
      {chips.length ? (
        <ul className={m.txChips} aria-label="Active filters" data-testid="tx-filter-chips">
          {chips.map((c) => <li key={c.key}><span>{c.label}</span><a href={c.removeHref} aria-label={`Remove filter ${c.label}`}>×</a></li>)}
          <li className={m.txClear}><a href={clearHref}>Clear all</a></li>
        </ul>
      ) : null}
      {!f.success ? <p role="alert" className={`${s.result} ${s.resultError}`}>Some filters were not valid and were ignored.</p> : null}
      {/* B352 mockup 02: nothing sits between the filter row and the table; the count moves to the footer when rows are shown */}
      {shownCount === 0 ? countLine : null}
      {shownCount === 0 ? <Empty>{total === 0 && !active ? "No payments are reconciled yet. Run reconciliation from the daily report." : "No payment matches these filters."}</Empty> : (
        <PaymentsTable rows={visible.map((r) => ({ ...r, panelHref: txPanelHref(sp, r.orderId) }))} openOrder={openOrder} columnsSlotId={COLUMNS_SLOT} columnsKey={`clearline:transactions:columns:${ctx.orgId}:${ctx.userId}`} />
      )}
      {shownCount > 0 ? (
        <div className={m.pagerRow} data-testid="payments-footer">
          {/* B226 mockup 02 footer: the rows shown, and what the amounts are; the USD figure is only ever from a recorded rate */}
          <div className={m.txFooterText}>
            <p className={s.small} data-testid="payments-pager">Showing {shownRange(pageNo, PAGE, shownCount)} · amounts in token units · USD equivalent at a recorded rate, where there is one</p>
            {countLine}
          </div>
          {pages > 1 ? (
            <nav className={m.pager} aria-label="Pages of payments">
              {pageNo > 1 ? <a href={pageHref(pageNo - 1)} rel="prev" aria-label="Previous page">‹ Prev</a> : null}
              {pageItems(pageNo, pages).map((it) => it.kind === "gap"
                ? <span key={it.key} aria-hidden="true">…</span>
                : it.current
                  ? <span key={it.n} aria-current="page" className={m.pagerCurrent}><span className="sr-only">Page </span>{it.n}</span>
                  : <a key={it.n} href={pageHref(it.n)} aria-label={`Page ${it.n}`}>{it.n}</a>)}
              {pageNo < pages ? <a href={pageHref(pageNo + 1)} rel="next" aria-label="Next page">Next ›</a> : null}
            </nav>
          ) : null}
        </div>
      ) : null}
    </>
  );
  if (!openOrder) return list;
  return (
    <div className={m.txSplit}>
      <div className={m.txList}>{list}</div>
      <TxPanel ctx={ctx} orderId={openOrder} tab={txTabOf(one(tabQ))} query={sp} entities={shell.entities} />
    </div>
  );
}
