/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every page is a full load rendered on the server from the database (as in rc5 Control) */
import type { Metadata } from "next";
import { DIFFERENCE_TYPES } from "@/server/db/merchant-schema";
import { PaymentFilters, merchantPaymentsPage } from "@/server/merchant";
import { batchIds, dataAsOf, partsSummaryOf } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import { pageContext } from "@/server/control-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { Empty, differenceLabel, one } from "@/components/merchant/ui";
import { PaymentsTable } from "@/components/merchant/payments-table";
import { paymentChainChecks } from "@/server/chain-checks";
import { paymentTabs } from "@/lib/clearline/merchant/payment-tabs";
import { can } from "@/server/authz";

export const metadata: Metadata = { title: "Transactions" };

const RESULTS = [["matched", "Matched"], ["matched_with_difference", "Matched with difference"], ["suggested_for_review", "Suggested for review"], ["exception", "Exception"]] as const;
const NETWORKS = [["tron", "TRON"], ["ethereum", "Ethereum"]] as const;
const TOKENS = [["USDT", "USDT (TRON contract TR7NHq…)"], ["USDC", "USDC (Ethereum contract 0xA0b8…)"]] as const;
const num = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined);
/** Rows per page: the list is paged so a month of payments loads quickly; filters and the count cover every payment. */
const PAGE = 100;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // the payments scan starts at once, beside the page shell (the shell's dataAsOf, the age reference, is awaited only
  // where ages are needed); the access checks below still run before anything is shown
  const member = merchantMember();
  const sp = await searchParams;
  const f = PaymentFilters.safeParse({
    entityId: one(sp.entity), result: one(sp.result), differenceType: one(sp.difference), network: one(sp.network), token: one(sp.token), batchId: one(sp.batch),
    minAgeDays: num(one(sp.minAge)), maxAgeDays: num(one(sp.maxAge)), search: one(sp.search), pending: one(sp.pending) === "1" ? true : undefined,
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
  const [pg, batches] = await Promise.all([pgP, batchIds(ctx)]);
  const active = Object.values(filters).some((v) => v !== undefined && v !== asOf) || orders.length > 0;
  const { pages, pageNo } = pg;
  const total = pg.total, shownCount = pg.shown;
  // feat/chain-live: a payment whose chain check is queued or running shows "Checking chain…" (its verdict updates after)
  const checks = await paymentChainChecks(ctx, pg.rows.map((r) => r.orderId));
  const checkOf = (orderId: string) => { const c = checks.get(orderId); return !c ? null : c.status === "queued" || c.status === "running" ? "checking" as const : c.status === "failed" ? "failed" as const : null; };
  const visible = pg.rows.map((r, i) => ({ ...r, parts: partsSummaryOf(pg.records[i]), chainCheck: checkOf(r.orderId) }));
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
  const pageHref = (n: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) { const x = one(v); if (x && k !== "page") u.set(k, x); }
    if (n > 1) u.set("page", String(n));
    const qs = u.toString();
    return `/control/merchant/payments${qs ? `?${qs}` : ""}`;
  };

  return (
    <>
      <div className={m.titleRow}>
        {/* v4 M3b (mockup 02-transactions): "Transactions" with the number of payments that pass the filters (every tab) */}
        <h1 className={s.title}>Transactions <span className={m.titleCount} data-testid="transactions-count">{total.toLocaleString("en-US")}</span></h1>
        {canExport && shownCount > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={exportHref} download data-testid="transactions-export-csv">Export CSV</a> : null}
      </div>
      <p className={s.lede}>Every payment with its five records kept apart: what the chain shows, what the provider claims, what the bank shows, what the ledger owes, and Clearline&rsquo;s explanation.</p>
      <nav aria-label="Payments by status" data-testid="payment-tabs">
        <ul className={m.statusTabs}>
          {tabs.map((t) => (
            <li key={t.id}><a href={tabHref(t.params)} aria-current={t.current ? "page" : undefined} data-testid={`payment-tab-${t.id}`}>
              {t.label} <span className={m.statusTabCount}>{t.count.toLocaleString("en-US")}</span></a></li>
          ))}
        </ul>
      </nav>
      <form className={m.filters} method="get" action="/control/merchant/payments" aria-label="Filter payments">
        <div className={s.field}><label className={s.label} htmlFor="f-entity">Entity</label>
          <select className={s.select} id="f-entity" name="entity" defaultValue={one(sp.entity) ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-result">Result</label>
          <select className={s.select} id="f-result" name="result" defaultValue={one(sp.result) ?? ""}><option value="">Any</option>{RESULTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-diff">Difference type</label>
          <select className={s.select} id="f-diff" name="difference" defaultValue={one(sp.difference) ?? ""}><option value="">Any</option>{DIFFERENCE_TYPES.map((v) => <option key={v} value={v}>{differenceLabel(v)}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-network">Network</label>
          <select className={s.select} id="f-network" name="network" defaultValue={one(sp.network) ?? ""}><option value="">Any</option>{NETWORKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-token">Token</label>
          <select className={s.select} id="f-token" name="token" defaultValue={one(sp.token) ?? ""}><option value="">Any</option>{TOKENS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-batch">Settlement batch</label>
          <select className={s.select} id="f-batch" name="batch" defaultValue={one(sp.batch) ?? ""}><option value="">Any</option>{batches.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
        <div className={s.field}><label className={s.label} htmlFor="f-min">Age at least (days)</label>
          <input className={s.input} id="f-min" name="minAge" inputMode="numeric" pattern="[0-9]*" defaultValue={one(sp.minAge) ?? ""} /></div>
        <div className={s.field}><label className={s.label} htmlFor="f-max">Age at most (days)</label>
          <input className={s.input} id="f-max" name="maxAge" inputMode="numeric" pattern="[0-9]*" defaultValue={one(sp.maxAge) ?? ""} /></div>
        <div className={`${s.field} ${m.wide}`}><label className={s.label} htmlFor="f-search">Search order, tx hash or deposit address</label>
          <input className={s.input} id="f-search" name="search" type="search" maxLength={200} defaultValue={one(sp.search) ?? ""} /></div>
        {f.success && f.data.pending ? <input type="hidden" name="pending" value="1" /> : null}
        <div className={s.row}><button type="submit" className={s.button}>Apply filters</button>{active ? <a href="/control/merchant/payments">Clear</a> : null}</div>
      </form>
      {!f.success ? <p role="alert" className={`${s.result} ${s.resultError}`}>Some filters were not valid and were ignored.</p> : null}
      <p className={s.small} role="status" data-testid="payments-count">{shownCount} of {total} payments{orders.length ? ` (the ${orders.length} payments behind one bridge line)` : ""}. Age is measured from the latest data ({asOf ? asOf.slice(0, 10) : "none"}){shell.dataMode !== "sample" ? "." : ", so illustrative data ages the same way every day."}</p>
      {shownCount === 0 ? <Empty>{total === 0 && !active ? "No payments are reconciled yet. Run reconciliation from the daily report." : "No payment matches these filters."}</Empty> : (
        <PaymentsTable rows={visible} />
      )}
      {pages > 1 ? (
        <nav className={m.pager} aria-label="Pages of payments" data-testid="payments-pager">
          <span className={s.small}>Showing {(pageNo - 1) * PAGE + 1}–{Math.min(pageNo * PAGE, shownCount)} of {shownCount} · page {pageNo} of {pages}</span>
          {pageNo > 1 ? <a href={pageHref(pageNo - 1)} rel="prev">Previous page</a> : null}
          {pageNo < pages ? <a href={pageHref(pageNo + 1)} rel="next">Next page</a> : null}
        </nav>
      ) : null}
    </>
  );
}
