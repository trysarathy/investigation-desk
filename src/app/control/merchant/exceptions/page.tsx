import type { Metadata } from "next";
import { exceptionQueue } from "@/server/exception-queue";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import { pageNow } from "@/server/demo-build";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { Empty, age, fiat, networkLabel, one, token } from "@/components/merchant/ui";
import { ExceptionsQueue, ReviewQueue, type QueueRow } from "@/components/merchant/exceptions-queue";
import { SavedViews } from "@/components/merchant/saved-views";
import { PhoneFilters } from "@/components/merchant/PhoneFilters";
import { exceptionTypeLabel, typeFilter } from "@/lib/clearline/merchant/close-cockpit";
import { ageTargetsLine, receiptSubject, filterQueue, inTab, isClosed, openValue, overSla, queueTab, queueTabs, typeTone, type QueueAmount } from "@/lib/clearline/merchant/exception-queue";

export const metadata: Metadata = { title: "Exceptions" };
const PATH = "/control/merchant/exceptions";
const COLUMNS_SLOT = "exceptions-columns-slot";
const SEARCH_SLOT = "exceptions-search-slot";

function shownAmount(a: QueueAmount): QueueRow["amount"] {
  if (!a) return null;
  if (a.kind === "needs_rate") return "needs_rate";
  if (a.kind === "token") return { text: token(a.base, a.decimals, "").trim(), unit: a.symbol, sort: a.base };
  const v = BigInt(a.minor), abs = fiat(v < 0n ? -v : v, a.currency).replace(a.currency, "").trim();
  return { text: `${v < 0n ? "-" : "+"}${abs}`, unit: a.currency, sort: a.minor };
}

export default async function ExceptionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const v = await exceptionQueue(ctx);
  const now = pageNow(shell.dataMode); // demo build: the demo clock for a demo organisation, so ages never drift
  const f = { entity: one(sp.entity) ?? null, type: one(sp.type) ?? null, owner: one(sp.owner) ?? null, sla: one(sp.sla) ?? null };
  const tab = queueTab(one(sp.status));
  const filtered = filterQueue(v.exceptions, f, ctx.userId, now);
  const tabs = queueTabs(filtered, tab);
  const shown = filtered.filter((e) => inTab(tab, e.queueStatus));
  const open = v.exceptions.filter((e) => !isClosed(e.queueStatus));
  const value = openValue(open);
  const active = Object.values(f).some(Boolean);
  const href = (status: string) => {
    const u = new URLSearchParams();
    if (status !== "open") u.set("status", status);
    for (const [k, val] of Object.entries(f)) if (val) u.set(k, val);
    return u.size ? `${PATH}?${u}` : PATH;
  };
  // the CSV holds the same rows as the table: this tab, these filters
  const csvHref = `/api/control/merchant/exports/exceptions?${new URLSearchParams({ status: tab, ...Object.fromEntries(Object.entries(f).filter((e): e is [string, string] => !!e[1])) })}`;
  const types = typeFilter(v.exceptions, null).chips.sort((a, b) => a.label.localeCompare(b.label));
  const mayAssign = can(ctx.role, "merchant_investigate");
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Workspace / Exceptions</p>
      <div className={m.titleRow}>
        <h1 className={s.title}>Exceptions <span className={m.titleCount} data-testid="exceptions-count">{open.length} open{value.totals.map((t) => ` · ${fiat(t.minor, t.currency)}`).join("")}</span></h1>
        {/* B361 (mockup 05-exceptions-dark: "Exceptions 14 open · …" then only Export CSV on the title row): the top bar
            already says "Updated just now" and refreshes the page; a second copy here showed it twice and ran a second timer */}
        {can(ctx.role, "merchant_export") && shown.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={csvHref} download data-testid="export-exceptions-csv">Export CSV</a> : null}
      </div>
      <nav aria-label="Exceptions by status" data-testid="exception-tabs">
        <ul className={m.statusTabs}>
          {tabs.map((t) => <li key={t.id}><a href={href(t.id)} aria-current={t.current ? "page" : undefined} data-testid={`exception-tab-${t.id}`}>{t.label} <span className={m.statusTabCount}>{t.count.toLocaleString("en-US")}</span></a></li>)}
        </ul>
      </nav>
      {/* B333 (mockup 05: "Type ▾ · Owner ▾ · SLA ▾ … View: My queue ▾ · Columns"): one row, the filters at the left and
          "View" and the table's Columns menu at the right, as Transactions (B227); wraps on a phone */}
      {/* B363: on a phone the four filter pills fold behind one "Filters" button; search, View and Columns stay */}
      <PhoneFilters formId="exceptions-filters" active={Object.values(f).filter(Boolean).length} testId="exceptions-toolbar-row">
      {/* B348 (mockup 05: "Search exceptions" first on the filter row): the queue puts its search box here, outside the
          GET form so Enter in it never submits the filters; empty while no table is shown */}
      <div id={SEARCH_SLOT} className={m.txSearchSlot} data-testid="exceptions-search-slot" />
      {/* a plain GET form, so it works without JavaScript; the tabs keep these filters */}
      <form id="exceptions-filters" className={`${m.txToolbar} ${x.filterRow}`} method="get" action={PATH} role="search" aria-label="Filter exceptions" data-testid="type-filter">
        <div className={m.txChip}><label htmlFor="f-type">Type</label>
          <select id="f-type" name="type" defaultValue={f.type ?? ""}><option value="">Any</option>
            {types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
            {f.type && !types.some((t) => t.type === f.type) ? <option value={f.type}>{exceptionTypeLabel(f.type)}</option> : null}</select></div>
        <div className={m.txChip}><label htmlFor="f-owner">Owner</label>
          <select id="f-owner" name="owner" defaultValue={f.owner ?? ""}><option value="">Any</option><option value="mine">Me and unassigned</option><option value="me">Me</option><option value="none">Unassigned</option>
            {v.owners.map((o) => <option key={o.userId} value={o.userId}>{o.name}</option>)}</select></div>
        <div className={m.txChip}><label htmlFor="f-sla">Age</label>
          <select id="f-sla" name="sla" defaultValue={f.sla ?? ""}><option value="">Any</option><option value="over">Over target</option><option value="2d">Older than 2 days</option></select></div>
        <div className={m.txChip}><label htmlFor="f-entity">Entity</label>
          <select id="f-entity" name="entity" defaultValue={f.entity ?? ""}><option value="">All</option>{shell.entities.map((e) => <option key={e.id} value={e.id}>{e.id}</option>)}</select></div>
        {tab !== "open" ? <input type="hidden" name="status" value={tab} /> : null}
        <button type="submit" className={`${s.button} ${m.txApply}`}>Apply filters</button>
        {active ? <a href={tab === "open" ? PATH : `${PATH}?status=${tab}`} className={s.small}>Clear all</a> : null}
      </form>
      <div className={m.txViewCols} data-testid="exceptions-view-columns">
        {/* outside the filter form because it holds its own small form */}
        <SavedViews path={PATH} storageKey={`clearline:exceptions:views:${ctx.orgId}:${ctx.userId}`}
          query={new URLSearchParams({ status: tab, ...Object.fromEntries(Object.entries(f).filter((e): e is [string, string] => !!e[1])) }).toString()} />
        {/* the queue's Columns menu is placed here (B333); empty while no table is shown */}
        <div id={COLUMNS_SLOT} className={m.txColumnsSlot} />
      </div>
      </PhoneFilters>
      {shown.length === 0 ? <Empty>{active ? "No exception matches these filters." : tab === "open" ? `No open exceptions${shell.entities.length ? "" : " (no entities yet)"}.` : "Nothing here yet."}</Empty> : (
        <ExceptionsQueue columnsSlotId={COLUMNS_SLOT} searchSlotId={SEARCH_SLOT} columnsKey={`clearline:exceptions:columns:${ctx.orgId}:${ctx.userId}`} label={tab === "all" ? "All exceptions" : `${tabs.find((t) => t.current)!.label} exceptions`} rows={shown.map((e) => ({
          id: e.id, orderId: e.orderId, customer: e.customer, ownerRole: e.ownerRole, ownerName: e.ownerName, ownerUserId: e.ownerUserId, openedAt: e.openedAt, reason: e.reason, nextStep: e.nextStep,
          evidenceCount: e.evidenceCount, noteCount: e.noteCount, pendingResolutionVersion: e.pendingResolutionVersion, typeLabel: exceptionTypeLabel(e.type), tone: typeTone(e.type), queueStatus: e.queueStatus,
          subject: e.receipt ? receiptSubject(e.receipt, e.sender, networkLabel(e.receipt.network), e.senderCustomer)
            : e.seen ? receiptSubject(e.seen, e.sender, networkLabel(e.seen.network), e.senderCustomer) : null, // B292
          age: isClosed(e.queueStatus) ? null : age(e.openedAt, now), late: overSla(e, now), slaDays: e.targetDays, amount: shownAmount(e.amount ?? e.seen?.amount ?? null), rail: e.rail,
          suggestion: isClosed(e.queueStatus) ? { label: `Closed${e.closedAt ? ` ${e.closedAt.slice(0, 10)}` : ""}`, sentence: e.queueStatus === "written_off" ? "A second person approved the write-off." : "Nothing left to do." } : e.suggestion,
        }))} owners={mayAssign && (tab === "open" || tab === "investigating") ? v.owners : undefined} />
      )}
      <p className={x.foot}>
        <span data-testid="age-targets">{ageTargetsLine(v.ageTargets)}{can(ctx.role, "manage_policy") ? <> <a href="/control/merchant/settings?tab=rules">Change in Settings</a></> : null}{value.withoutValue ? ` ${value.withoutValue} open without a value in your currency (not in the total).` : ""}</span>
        {can(ctx.role, "merchant_export") ? <a href="/api/control/merchant/exports/results?kind=matched" data-testid="export-matched-csv">Matched payments (CSV)</a> : null}
      </p>
      <section className={s.section} aria-labelledby="review">
        <h2 className={s.h2} id="review">Suggested for review ({v.needsReview.length})</h2>
        {v.needsReview.length === 0 ? <p>No payment is waiting for a review.</p> : (
          <ReviewQueue rows={v.needsReview.map((r) => ({ orderId: r.orderId, owner: r.attention?.owner ?? "—", reason: r.attention?.reason ?? r.ruleId, nextStep: r.attention?.nextStep ?? "—", rail: r.rail }))} />
        )}
      </section>
    </>
  );
}
