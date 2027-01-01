import type { Metadata } from "next";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant";
import { dataAsOf, monthEndView, railsOf } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { EntityMonthForm, pickEntityMonth } from "@/components/merchant/EntityMonth";
import { Empty, PendingSignOff, one } from "@/components/merchant/ui";
import { NoEntity } from "@/components/merchant/no-entity";
import { FiatAmount } from "@/components/merchant/FiatAmount";
import { StaticTable } from "@/components/merchant/StaticTable";
import { Mono, StatusBadge } from "@/components/ui";
import g from "@/components/merchant/screens-g2.module.css";
import { NEEDS_A_RATE } from "@/lib/clearline/merchant/fiat-value";
import { listPeriods } from "@/server/period-close";
import { DecidePeriodLock, RequestPeriodLock } from "@/components/merchant/period-close";
import { xeroPostingEnabled } from "@/server/ledger-posting";
import { closeCockpitView } from "@/server/merchant";
import { CompletenessMeter } from "@/components/ui/CompletenessMeter";
import { certificateLinks } from "@/lib/clearline/exports/certificate";
import { blockersToClose, cockpitHeader, typeBars } from "@/lib/clearline/merchant/cockpit-header";
import { ROLE_LABELS, can, isAppRole } from "@/server/authz";
import k from "@/components/merchant/cockpit.module.css";
import { needsAttention } from "@/lib/clearline/merchant/needs-attention";
import { NeedsAttentionTable } from "@/components/merchant/needs-attention";

const ordersHref = (ids: string[]) => ids.length ? `/control/merchant/payments?orders=${encodeURIComponent(ids.slice(0, 200).join(","))}` : undefined;

export const metadata: Metadata = { title: "Close" };

export default async function MonthEndPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const pick = pickEntityMonth(shell.entities, one(sp.entity), one(sp.month));
  if (!pick) return (<><h1 className={s.title}>Close</h1><NoEntity role={ctx.role} /></>);
  const { entity, month } = pick;
  const [v, cc] = await Promise.all([monthEndView(ctx, entity.id, month, dataAsOf(shell.entities)), closeCockpitView(ctx, entity.id, month)]);
  const invoiceIds = (ids: string[]) => ids.filter((id) => !id.startsWith("EX-") && !id.startsWith("CHAIN-REORG-"));
  const cur = v.currency;
  const ready = v.journals.filter((j) => j.status === "proposed");
  const periods = await listPeriods(ctx, entity.id);
  const lock = periods.periods.find((p) => p.period === month);
  const h = cockpitHeader(month, cc);
  const bars = typeBars(cc.exceptionsByType);
  const asOf = dataAsOf(shell.entities);
  const blockers = blockersToClose({
    month, entityId: entity.id, groups: cc.exceptionsByType, oldestOpenedAt: cc.oldestOpenedAt, awaitingReview: cc.awaitingReview,
    missingData: cc.completeness.missingData, missingHref: ordersHref(cc.orderIds.missing) ?? "/control/merchant/payments",
    periodStatus: lock?.status ?? "open", refMs: asOf ? Date.parse(asOf) : Date.now(),
    roleLabel: (r) => (isAppRole(r) ? ROLE_LABELS[r] : r),
  });
  // D3 part 3: "Needs attention", with each payment's clear line
  const rails = await railsOf(ctx, [...new Set(cc.attention.map((a) => a.orderId).filter((x): x is string => !!x))]);
  const attention = needsAttention(cc.attention.map((a) => ({ ...a, owner: isAppRole(a.owner) ? ROLE_LABELS[a.owner] : a.owner, rail: a.orderId ? rails.get(a.orderId) ?? null : null })), asOf ? Date.parse(asOf) : Date.now());
  return (
    <>
      <div className={k.head}>
        <div>
          <h1 className={k.title}>Close {h.monthName}</h1>
          <p className={k.answer} data-testid="close-answer">{h.answer}</p>
        </div>
        <p className={k.actions}>
          {can(ctx.role, "merchant_export") ? <a className={k.secondary} data-testid="export-evidence-pack" href={`/api/control/merchant/exports/month-end?entity=${encodeURIComponent(entity.id)}&month=${month}&format=signed`}>Export evidence pack</a> : null}
          {h.openExceptions ? <a className={k.primary} data-testid="review-exceptions" href={`/control/merchant/exceptions?entity=${encodeURIComponent(entity.id)}`}>Review {h.openExceptions.toLocaleString("en-US")} {h.openExceptions === 1 ? "exception" : "exceptions"}</a> : null}
        </p>
      </div>
      <p className={s.small}>For {entity.name}: what is still open at the end of {month}, money confirmed but not yet settled, exceptions by age, foreign-currency balances and the journal proposals ready to export.</p>
      <EntityMonthForm action="/control/merchant/month-end" entities={shell.entities} entity={entity} month={month} label="Choose entity and month" />

      <section className={s.section} aria-labelledby="can-close" data-testid="close-cockpit">
        <h2 className={s.h2} id="can-close">Can I close {month}?</h2>
        <p className={s.small}>Invoices issued in {month} ({entity.name}&apos;s calendar), plus any receipt no invoice explains yet. Every count opens the payments behind it.</p>
        <ul className={k.cards}>
          <li className={k.card}>
            <p className={k.cardLabel}>Completeness</p>
            <CompletenessMeter {...cc.completeness} hrefs={{ system: ordersHref(cc.orderIds.system), person: ordersHref(cc.orderIds.person), open: ordersHref(invoiceIds(cc.orderIds.open)), missing: ordersHref(cc.orderIds.missing) }} />
          </li>
          <li className={k.card}>
            <p className={k.cardLabel}>Auto-matched</p>
            <span className={k.big} data-testid="auto-match-rate">{cc.autoMatch.n ? <a href={ordersHref(cc.orderIds.system) ?? "/control/merchant/payments"}>{cc.autoMatch.percent}</a> : cc.autoMatch.percent}</span>
            <span className={k.sub}>{cc.autoMatch.matched.toLocaleString("en-US")} of {cc.autoMatch.n.toLocaleString("en-US")} invoices, by the system</span>
          </li>
          <li className={k.card}>
            <p className={k.cardLabel}>Open exceptions</p>
            <span className={k.big} data-testid="open-exceptions"><a href={`/control/merchant/exceptions?entity=${encodeURIComponent(entity.id)}`}>{h.openExceptions.toLocaleString("en-US")}</a></span>
            <span className={k.sub}><FiatAmount minor={h.openValueMinor} currency={cc.currency} /> to explain{h.openValueUnknown ? `, + ${h.openValueUnknown} without a known value` : ""}</span>
          </li>
          <li className={k.card}>
            <p className={k.cardLabel}>Last data load</p>
            <span className={k.big}>{entity.dataAsOf ? <time dateTime={entity.dataAsOf}>{entity.dataAsOf.slice(0, 10)}</time> : "None"}</span>
            <span className={k.sub}>{entity.dataAsOf ? `${entity.dataAsOf.slice(11, 16)} UTC` : "No chain data yet"}{cc.lastRunAt ? `; last run ${cc.lastRunAt.slice(0, 16).replace("T", " ")} UTC` : "; not run yet"}</span>
          </li>
        </ul>
        <div className={k.pair}>
          <div className={k.pairItem}>
          {cc.exceptionsByType.length === 0 ? <p className={s.row}><StatusBadge kind="matched" label="No open exceptions for this month" /></p> : (<>
            {/* B159: the same rows for this entity and month; Finance, an Approver or an Admin */}
            {can(ctx.role, "merchant_export") ? <p className={s.row}><a className={`${s.button} ${s.buttonSecondary}`} href={`/api/control/merchant/exports/close-types?entity=${encodeURIComponent(entity.id)}&month=${month}`} download data-testid="export-close-types-csv">Export CSV</a></p> : null}
            <div className={g.wrap} role="region" aria-label="Open exceptions by type" tabIndex={0}>
              <table className={`${g.dense} ${k.typesTable}`} data-testid="exceptions-by-type">
                <caption>Open exceptions by type (each opens the inbox filtered to it): what blocks the close, the amount still to explain (open balance, or what was paid over) and who owns it</caption>
                <thead><tr><th scope="col">Type</th><th scope="col" className={k.barCell}><span className={s.small}>Share of value</span></th><th scope="col" className={g.num}>Open</th><th scope="col" className={g.num}>Amount to explain</th><th scope="col">Owner</th></tr></thead>
                <tbody>{cc.exceptionsByType.map((x) => {
                  const href = `/control/merchant/exceptions?entity=${encodeURIComponent(entity.id)}&type=${encodeURIComponent(x.type)}`;
                  return (
                    <tr key={x.type}>
                      {/* B318 (list style of mockup 01 "Exceptions by type"): the type in the table's ink, underlined on hover and focus */}
                      <th scope="row" className={k.typeCell}><a href={href}>{x.label}</a></th>
                      <td className={k.barCell}><span className={k.bar} aria-hidden="true"><span style={{ width: `${Math.round((bars[x.type] ?? 0) * 100)}%` }} /></span></td>
                      <td className={g.num}>{x.count.toLocaleString("en-US")}</td>
                      <td className={g.num}><FiatAmount minor={x.valueMinor} currency={cc.currency} />{x.valueUnknown ? <span className={`${s.small} ${k.note}`}> + {x.valueUnknown} without a known value</span> : null}</td>
                      <td>{x.owners.join(", ")}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          </>)}
          </div>
          <div className={`${k.card} ${k.pairItem}`} data-testid="blockers-to-close">
            <h3 className={k.cardTitle} id="blockers">Blockers to close</h3>
            <ul className={k.blockers} aria-labelledby="blockers">{blockers.map((b) => (
              <li key={b.key} className={k.blocker} data-done={b.done ? "true" : "false"} data-testid={`blocker-${b.key}`}>
                <span className={k.check} aria-hidden="true" />
                <span className={k.blockerText}>
                  <a href={b.href}>{b.title}</a>
                  <span className={k.sub}>{b.detail}</span>
                </span>
                <span className={k.blockerMeta}>{b.done ? "Done" : <>{b.owners.length ? b.owners.join(", ") : "Unassigned"}{b.ageDays !== null ? <> · {b.ageDays} d</> : null}</>}<span className={k.vh}>{b.done ? "" : ", not done"}</span></span>
              </li>
            ))}</ul>
          </div>
        </div>
        <div className={`${k.card} ${k.attention}`} data-testid="needs-attention">
          <div className={k.attentionHead}>
            <h3 className={k.cardTitle} id="attention">Needs attention{attention.total ? ` (${attention.total.toLocaleString("en-US")})` : ""}</h3>
            {attention.total ? <p className={k.sub} id="attention-keys"><kbd>J</kbd> / <kbd>K</kbd> to move · <kbd>Enter</kbd> to open · residual = received − expected</p> : null}
          </div>
          {attention.total === 0 ? <p className={s.small}>Nothing needs a person for {month}: no open exception and no suggested match waiting.</p> : (
            <>
              <NeedsAttentionTable rows={attention.rows} currency={cc.currency} />
              {attention.total > attention.rows.length ? <p className={s.small}><a href={`/control/merchant/exceptions?entity=${encodeURIComponent(entity.id)}`}>See all {attention.total.toLocaleString("en-US")} in the exceptions inbox</a> (showing the {attention.rows.length} with the largest residual).</p> : null}
            </>
          )}
        </div>
        {can(ctx.role, "merchant_export") ? (() => {
          const cert = certificateLinks(entity.id, month, cc.completeness.open + cc.completeness.missingData);
          return (
            <div data-testid="generate-certificate">
              <h3 className={s.small}><strong>Month closed certificate</strong></h3>
              <p className={s.small}>{cert.hint}</p>
              <ul>
                <li><a style={{ display: "inline-block", padding: "4px 0" }} href={cert.pdf}>Generate the certificate (PDF)</a>: the verdict, counts and every unexplained item on the first page of the month-end pack.</li>
                <li><a style={{ display: "inline-block", padding: "4px 0" }} href={cert.signed}>Signed pack with certificate.json and payments.csv</a>: anyone can check it on the <a href="/control/verify">Verify a pack</a> page.</li>
              </ul>
            </div>
          );
        })() : null}
      </section>

      <section className={s.section} aria-labelledby="signoff">
        <h2 className={s.h2} id="signoff">Month-end sign-off</h2>
        <p className={s.small} data-testid="period-status">{lock?.status === "locked" ? `${month} is locked: nothing in it can change. A later run that would decide one of its payments differently files a correction in the next open month.`
          : lock?.status === "requested" ? `${month} is waiting for an Admin to lock it (the person who asked cannot).` : lock?.status === "rejected" ? `The last sign-off request for ${month} was rejected; it can be asked again.` : `${month} is open.`}</p>
        {(!lock || lock.status === "rejected") && can(ctx.role, "period_close_request") ? <RequestPeriodLock entityId={entity.id} period={month} /> : null}
        {lock?.status === "requested" && !lock.mine && can(ctx.role, "period_close_approve") ? <DecidePeriodLock entityId={entity.id} period={month} /> : null}
        {periods.corrections.length ? (
          <>
            <div className={m.titleRow}>
              <h3 className={s.h3} id="corrections">Corrections of locked months ({periods.correctionsTotal})</h3>
              {/* B257: the same rows for this entity; Finance, an Approver or an Admin */}
              {can(ctx.role, "merchant_export") ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/corrections?entity=${encodeURIComponent(entity.id)}`} download data-testid="export-corrections-csv">Export CSV</a> : null}
            </div>
            {/* B373: the newest 200 only; say so rather than cut the list quietly (Export CSV has every one) */}
            {periods.correctionsTotal > periods.corrections.length ? <p className={s.small} data-testid="corrections-capped">Showing the newest {periods.corrections.length} of {periods.correctionsTotal} corrections.{can(ctx.role, "merchant_export") ? " Export CSV has all of them." : ""}</p> : null}
            <div role="region" aria-label="Corrections of locked months" tabIndex={0} className={g.region}>
              <StaticTable label="Corrections of locked months" filterLabel="Filter corrections" filterable testId="corrections-table" columnsKey={`clearline:corrections:columns:${ctx.orgId}:${ctx.userId}`}
                columns={[
                  { id: "payment", header: "Payment", sortable: true, hideable: false, rowHeader: true },
                  { id: "corrects", header: "Corrects", sortable: true },
                  { id: "filed", header: "Filed in", sortable: true },
                  { id: "kept", header: "Decision kept", sortable: true },
                  { id: "now", header: "Would now be", sortable: true },
                ]}
                rows={periods.corrections.map((c) => ({
                  key: c.id,
                  sort: { payment: c.orderId, corrects: c.correctsPeriod, filed: c.correctionPeriod, kept: `${c.storedDecision ?? "none"} ${c.storedRuleId ?? ""}`, now: `${c.newDecision} ${c.newRuleId}` },
                  cells: {
                    payment: <a href={`/control/merchant/payments/${encodeURIComponent(c.orderId)}`} className={g.mono}>{c.orderId}</a>,
                    corrects: c.correctsPeriod, filed: c.correctionPeriod,
                    kept: <>{c.storedDecision ?? "none"} <span className={s.mono}>{c.storedRuleId ?? ""}</span></>,
                    now: <>{c.newDecision} <span className={s.mono}>{c.newRuleId}</span></>,
                  },
                }))} />
            </div>
          </>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby="recv">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="recv">Confirmed but not settled (receivable from the provider)</h2>
          {/* B151: the same rows for this entity and month; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && v.receivableFromProvider.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/receivable?entity=${encodeURIComponent(entity.id)}&month=${month}`} download data-testid="export-receivable-csv">Export CSV</a> : null}
        </div>
        {v.receivableFromProvider.length === 0 ? <p>None: every payment the provider confirmed this month is in a batch verified against a bank line.</p> : (
          <div role="region" aria-label="Receivable from the provider table" tabIndex={0} className={g.region}>
            <StaticTable label="Receivable from the provider" filterLabel="Filter batches" columnsKey={`clearline:receivable:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "batch", header: "Batch", sortable: true, hideable: false, rowHeader: true },
                { id: "amount", header: "Confirmed by the provider", numeric: true, sortable: true },
                { id: "payments", header: "Payments", sortable: true },
                { id: "why", header: "Why it is open", sortable: true },
              ]}
              rows={v.receivableFromProvider.map((g2) => ({
                key: g2.batchId,
                sort: { batch: g2.batchId, amount: String(g2.creditedMinor), payments: g2.orderIds.join(" "), why: g2.reason },
                cells: {
                  batch: g2.batchId.startsWith("(") ? g2.batchId : <a href={`/control/merchant/batches/${encodeURIComponent(g2.batchId)}`} className={g.mono}>{g2.batchId}</a>,
                  amount: <FiatAmount minor={g2.creditedMinor} currency={cur} />,
                  payments: <span className={g.wrapCell}>{g2.orderIds.map((o, i) => <span key={o}>{i ? ", " : ""}<a href={`/control/merchant/payments/${encodeURIComponent(o)}`} className={g.mono}>{o}</a></span>)}</span>,
                  why: <span className={g.wrapCell}>{g2.reason}</span>,
                },
              }))} />
          </div>
        )}
        <p className={s.small} data-testid="open-receivables">Open accounts receivable from customers (all payments of the entity): <FiatAmount minor={v.openReceivablesMinor} currency={cur} />{v.openReceivablesNeedingRate.count
          // v1 (#173): an open balance without a recorded rate is not counted as 0; it is named apart
          ? <>, plus {v.openReceivablesNeedingRate.count === 1 ? "1 token-priced invoice" : `${v.openReceivablesNeedingRate.count} token-priced invoices`} whose open balance {NEEDS_A_RATE} ({v.openReceivablesNeedingRate.orderIds.join(", ")}), not included in that total</> : null}.</p>
      </section>

      <section className={s.section} aria-labelledby="ages">
        <h2 className={s.h2} id="ages">Open exceptions by age ({v.openExceptions})</h2>
        {v.openExceptions ? <p className={s.row}><StatusBadge kind="exception" label={`${v.openExceptions} open`} /></p> : <p className={s.row}><StatusBadge kind="matched" label="No open exceptions" /></p>}
        <ul className={m.kpis}>{v.exceptionAges.map((a) => (
          <li className={m.kpi} key={a.label}><span className={m.kpiValue}>{a.ids.length}</span><span className={m.kpiLabel}>{a.label}</span>{a.ids.length ? <p className={s.small}>{a.ids.map((id, i) => <span key={id}>{i ? ", " : ""}<a href={`/control/merchant/exceptions/${encodeURIComponent(id)}`}>{id}</a></span>)}</p> : null}</li>
        ))}</ul>
        <p className={s.small}>Ages are measured from the latest data of this pilot. Write-offs: {v.writeoffs.pending} not yet decided, {v.writeoffs.approved} approved.</p>
      </section>

      <section className={s.section} aria-labelledby="fx">
        <h2 className={s.h2} id="fx">FX revaluation note</h2>
        <div className={s.panel}>
          <p>{entity.id} keeps its books in {v.fx.functionalCurrency}. {v.fx.foreignCurrencies.length ? `It holds balances in ${v.fx.foreignCurrencies.join(", ")}, which are revalued at the month-end closing rate.` : "Its settlements are in its own currency, so no balance needs revaluation; stablecoin receipts are converted at the provider's executed rate on each payment."}</p>
          <p className={s.small}>Clearline records the rates it saw and proposes no revaluation entry [assumption: the closing-rate source and the revaluation posting rule are for your accountant to set]. Rates on file:</p>
          {v.fx.rates.length ? <ul className={s.small}>{v.fx.rates.map((r) => <li key={`${r.pair}-${r.observedAt}`}><Mono>{r.pair} {r.rate}</Mono> ({r.source}, {r.observedAt.slice(0, 16).replace("T", " ")} UTC)</li>)}</ul> : <p className={s.small}>No rates on file.</p>}
        </div>
      </section>

      <section className={s.section} aria-labelledby="journals">
        <h2 className={s.h2} id="journals">Journal proposals ready to export ({ready.length})</h2>
        <p className={s.row}><PendingSignOff /> <span className={s.small}>Nothing posts automatically. Journal proposals are previews and files{xeroPostingEnabled() ? " until Finance posts an approved one to Xero from the Ledger page (posting is turned on for this server by the operator)" : "; posting to Xero is turned off on this server"}. Until an Admin signs the current <a href="/control/merchant/posting-rules">posting rules</a>, every journal is a draft. <a href={`/control/merchant/accounting?entity=${encodeURIComponent(entity.id)}&month=${month}`}>Open the accounting export</a>.</span></p>
        {/* B266: the same rows as the table below; Finance, an Approver or an Admin. A file only: it posts nothing */}
        {can(ctx.role, "merchant_export") && Object.keys(v.balances).length ? <p className={s.row}><a className={`${s.button} ${s.buttonSecondary}`} href={`/api/control/merchant/exports/net-movement?entity=${encodeURIComponent(entity.id)}&month=${month}`} download data-testid="export-net-movement-csv">Export CSV</a></p> : null}
        {Object.keys(v.balances).length ? (
          <div className={g.wrap} role="region" aria-label="Net movement by account table" tabIndex={0}>
            <table className={g.dense}>
              <caption>Net movement by account if every proposal were posted (debit positive)</caption>
              <thead><tr><th scope="col">Account</th><th scope="col" className={g.num}>Net</th></tr></thead>
              <tbody>{Object.entries(v.balances).map(([k, x]) => <tr key={k}><td>{MERCHANT_ACCOUNTS[k as keyof typeof MERCHANT_ACCOUNTS] ?? k}</td><td className={g.num}><FiatAmount minor={x} currency={cur} tone /></td></tr>)}</tbody>
            </table>
          </div>
        ) : <p>No journal proposals for this month.</p>}
      </section>

      <section className={s.section} aria-labelledby="exports">
        <h2 className={s.h2} id="exports">Exports</h2>
        {can(ctx.role, "merchant_export") ? (
          <>
            <p className={s.small}>Files only: downloading these posts nothing to any ledger. Journal drafts are for a Xero demo company or a QuickBooks sandbox, for an accountant to review; posting rules are pending sign-off.</p>
            <ul className={`${s.small} ${g.downloadList}`}>
              <li><a style={{ display: "inline-block", padding: "4px 0" }} data-testid="month-end-pack" href={`/api/control/merchant/exports/month-end?entity=${encodeURIComponent(entity.id)}&month=${month}`}>Download the month-end pack (ZIP)</a>: bridges, open exceptions with owner, reason and next step, journal proposals, provenance of every file used, rule-set version.</li>
              <li><a style={{ display: "inline-block", padding: "4px 0" }} data-testid="month-end-pdf" href={`/api/control/merchant/exports/month-end?entity=${encodeURIComponent(entity.id)}&month=${month}&format=pdf`}>Month-end pack (PDF)</a> · <a style={{ display: "inline-block", padding: "4px 0" }} data-testid="month-end-xlsx" href={`/api/control/merchant/exports/month-end?entity=${encodeURIComponent(entity.id)}&month=${month}&format=xlsx`}>(XLSX)</a>: bridges, receivable from the provider by batch, exceptions by age, write-offs with preparer and approver, FX revaluation, journals with their sign-off status, the evidence index with each payment&apos;s bank evidence level, and the checks that the totals agree across sections.</li>
              <li><a style={{ display: "inline-block", padding: "4px 0" }} data-testid="month-end-signed" href={`/api/control/merchant/exports/month-end?entity=${encodeURIComponent(entity.id)}&month=${month}&format=signed`}>Signed month-end pack (ZIP)</a>: the same files with an inclusion proof for every record against the signed daily roots, and a Clearline signature. Anyone can check it on the <a href="/control/verify">Verify a pack</a> page.</li>
              <li><a style={{ display: "inline-block", padding: "4px 0" }} href={`/api/control/merchant/exports/journal-draft?entity=${encodeURIComponent(entity.id)}&month=${month}&tool=xero`}>Xero manual journal draft (CSV)</a></li>
              <li><a style={{ display: "inline-block", padding: "4px 0" }} href={`/api/control/merchant/exports/journal-draft?entity=${encodeURIComponent(entity.id)}&month=${month}&tool=quickbooks`}>QuickBooks journal draft (CSV)</a></li>
            </ul>
          </>
        ) : <p className={s.small} data-testid="export-not-allowed">Exports are made by Finance, an Approver or an Admin.</p>}
      </section>
    </>
  );
}
