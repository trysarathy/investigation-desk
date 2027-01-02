/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every page is a full load rendered on the server from the database (as in rc5 Control) */
import type { Metadata } from "next";
import { dataAsOf, overviewCounts, sourceFreshness } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import { demoBuild } from "@/server/demo-build";
import { DEMO_LAST_DAY, DEMO_TODAY } from "@/lib/clearline/demo/clock";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { DecisionChip, EvidenceChip } from "@/components/merchant/ui";
import { FreshnessStrip } from "@/components/merchant/freshness";
import { BANK_EVIDENCE_SHORT, fmtFiat, type FiatCurrency } from "@/lib/clearline/merchant";
import { EntityMonthForm, pickEntityMonth } from "@/components/merchant/EntityMonth";
import { Mono } from "@/components/ui";
import { depositWords, matchedBar, matchedBarWords, overviewKpis, type ReceivedByChain } from "@/lib/clearline/merchant/overview";
import { groupValueCell } from "@/lib/clearline/merchant/close-cockpit";
import { overviewView } from "@/server/overview";
import { ChainBadge, isNetwork } from "@/components/merchant/chain-token";
import { SyncChip } from "@/components/merchant/sync-chip";
import { dayTicks, niceTicks, tickLabel } from "@/lib/clearline/merchant/chart-axis";
import { xeroPostingEnabled } from "@/server/ledger-posting";
import o from "@/components/merchant/overview.module.css";
import { integrityStatus } from "@/server/integrity/status";
import { auditBadge } from "@/lib/clearline/integrity/audit-badge";
import { sampleTour } from "@/lib/clearline/merchant/sample-tour";
import { shortExceptionLabel } from "@/lib/clearline/merchant/tx-status";
import { TRY_OFF_TOUR, tryWalletOn } from "@/server/try-wallet";

export const metadata: Metadata = { title: "Overview" };

const n = (x: number) => x.toLocaleString("en-US");

/** The five records Clearline follows for every payment, in order. Each is shown on its own and never merged. */
const STEPS = [
  { key: "providerRecords", title: "Provider record", from: "Your payment provider's export", what: "What the provider says happened: the quote, the amount it credited you, its fee and the settlement batch. A claim, not proof.", independent: false },
  { key: "chainTransfers", title: "Chain transfer", from: "The blockchain (TRON, Ethereum)", what: "The token transfer itself: network, token contract, amount, deposit address, confirmations. Independent evidence.", independent: true },
  { key: "orders", title: "Order", from: "Your own orders or invoices", what: "What the customer owed you, in your currency. Clearline ties the transfer to the order by its deposit address or reference, never by the amount alone.", independent: false },
  { key: "batches", title: "Settlement batch", from: "The provider's settlement report", what: "How the provider grouped the day's payments, less fees and refunds, into one payout. A claim until the bank shows it.", independent: false },
  { key: "bankLines", title: "Bank line", from: "Your bank statement or feed", what: "The payout arriving in your account. The batch ties only when gross − fees − refunds = net = this line, to the cent.", independent: true },
] as const;

/** Days between two instants, whole days, for "oldest" (never negative). */
const ageDays = (fromIso: string, ref: number) => Math.max(0, Math.floor((ref - Date.parse(fromIso)) / 86_400_000));

/**
 * "Received by chain": stacked bars per local day, one blue shade per chain (tokens --az-viz-1…4). Bar heights use
 * Number() of the exact decimal strings for geometry only; every number a person reads is the exact string.
 */
function ReceivedChart({ r }: { r: ReceivedByChain }) {
  const H = 160, W = 720, gap = 2;
  const totals = r.days.map((d) => r.series.reduce((a, s) => a + Number(s.byDay[d] ?? 0), 0));
  // B220 (mockup 01): bars sit on a round scale (0 · 50k · … · 200k) shown at the right, days every five under them
  const ticks = niceTicks(Math.max(0, ...totals));
  const max = ticks[ticks.length - 1];
  const bw = (W - gap * (r.days.length - 1)) / r.days.length;
  const at = (i: number) => `${((i * (bw + gap) + bw / 2) / W) * 100}%`;
  return (
    <figure className={o.chart}>
      <div className={o.plot}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="rbc-title" preserveAspectRatio="none" className={o.svg} data-testid="received-chart">
          <title id="rbc-title">{`Stablecoin received per day in ${r.month}, by chain: ${r.series.map((s) => `${s.label} ${s.total}`).join(", ") || "none"}`}</title>
          {ticks.slice(1).map((t) => <line key={t} className={o.grid} x1="0" x2={W} y1={H - (t / max) * (H - 4)} y2={H - (t / max) * (H - 4)} />)}
          {max > 0 ? r.days.map((d, i) => {
            let y = H;
            return <g key={d}>{r.series.map((s, k) => {
              const h = (Number(s.byDay[d] ?? 0) / max) * (H - 4);
              y -= h;
              return h > 0 ? <rect key={s.network} className={o[`v${(k % 4) + 1}`]} x={i * (bw + gap)} y={y} width={bw} height={h} /> : null;
            })}</g>;
          }) : null}
        </svg>
        {max > 0 ? <div className={o.yAxis} aria-hidden="true" data-testid="received-scale">{ticks.map((t) => (
          <span key={t} style={{ top: `${(1 - (t / max) * ((H - 4) / H)) * 100}%` }}>{tickLabel(t)}</span>))}</div> : null}
        <div className={o.xAxis} aria-hidden="true" data-testid="received-days">{dayTicks(r.days).map((t) => <span key={t.index} style={{ left: at(t.index) }}>{t.label}</span>)}</div>
      </div>
      {/* B401 (mockup 01): the swatches sit on the card's title row (ReceivedLegend); each chain's exact total stays
          here in one quiet line, since the Received KPI points to it and a phone has no hover */}
      <figcaption className={o.totals} data-testid="received-totals">
        {r.series.length ? r.series.map((s) => (
          <span key={s.network} className={o.total}>{s.label} <Mono>{s.total}</Mono> · {s.transfers} {s.transfers === 1 ? "transfer" : "transfers"}</span>
        )) : <span>No on-chain transfers stored for this month yet.</span>}
      </figcaption>
    </figure>
  );
}

/**
 * B401 (mockup 01 "USD equivalent per day · ■ Base ■ Ethereum ■ Tron ■ Solana"): the chart's legend on the card's
 * title row, one swatch and name per chain, so it fits the one row the mockup gives it. Each chain's exact total and
 * transfer count stay in the line under the bars, on hover and in the chart's accessible title.
 */
function ReceivedLegend({ r }: { r: ReceivedByChain }) {
  return (
    <span className={o.r} data-testid="received-legend">
      token amounts per day · {r.month}
      {r.series.map((s, k) => (
        <span key={s.network} className={o.legendItem} title={`${s.label}: ${s.total} · ${s.transfers} ${s.transfers === 1 ? "transfer" : "transfers"}`} data-network={s.network}>
          <span className={`${o.swatch} ${o[`v${(k % 4) + 1}`]}`} aria-hidden="true" />{s.label}
        </span>
      ))}
    </span>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ entity?: string; month?: string }> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const picked = shell.kind === "merchant" ? pickEntityMonth(shell.entities, sp.entity, sp.month) : null;
  const [c, fresh, ov, integ] = await Promise.all([overviewCounts(ctx), sourceFreshness(ctx), picked ? overviewView(ctx, picked.entity.id, picked.month) : Promise.resolve(null),
    can(ctx.role, "merchant_export") ? integrityStatus(ctx) : Promise.resolve(null)]);
  // v4 §6: the hash-chained audit log, checked inside the database on every view (roles that may export evidence)
  const audit = integ ? auditBadge(integ.chain) : null;
  const cur = (ov?.cockpit.currency ?? "USD") as FiatCurrency;
  const fmt = (minor: string) => fmtFiat(BigInt(minor), cur);
  const asOf = dataAsOf(shell.entities);
  const ref = asOf ? Date.parse(asOf) : Date.now();
  // B233 (mockup 01): "Unreconciled invoices" says their invoiced value and the oldest one's age, from the same "now" as "Oldest"
  const kpis = ov && picked ? overviewKpis({ cockpit: ov.cockpit, received: ov.received, currency: cur, month: picked.month, entityId: picked.entity.id, postingEnabled: xeroPostingEnabled(), formatMinor: fmt,
    unreconciled: { invoices: ov.cockpit.unreconciledInvoices, nowMs: ref } }) : [];
  // B232 (mockup 01): the thin bar under "Matched"; decoration, the counts are said in words on the Reconciliation report
  const bar = ov ? matchedBar(ov.cockpit.completeness) : [];
  const demo = demoBuild() && shell.dataMode === "demo";
  // B277: while live chain reads are off, the "Try a real wallet" stop says so before the visitor gets there
  const tour = !demo && shell.dataMode === "sample_company" ? sampleTour({ entityId: picked?.entity.id, month: picked?.month }).map((t) => (t.key === "wallet" && !tryWalletOn() ? { ...t, what: TRY_OFF_TOUR } : t)) : null;
  const evaluated = Object.values(c.decisions).reduce((a, x) => a + (x ?? 0), 0);
  return (
    <>
      {/* B360 (mockup 01: the cards start right under the title): the guided-tour link at the right of the crumb line, not on a row of its own */}
      {tour ? (
        <div className={o.crumbRow}><p className={o.crumb}>Workspace</p><a href="#start-h" className={o.tourJump} data-testid="tour-jump">New here? Follow the guided tour ({tour.length} stops)</a></div>
      ) : <p className={o.crumb}>Workspace</p>}
      <div className={o.head}>
        <h1 className={o.h1}>Overview {picked ? <span className={o.c}>{picked.entity.name} · {cur} books</span> : null}</h1>
        <div className={o.headRight}>{audit ? <a href="/control/merchant/evidence" className={audit.tone === "ok" ? o.stOk : o.stBreak} title={audit.detail} data-testid="audit-verified"><span aria-hidden="true">{audit.tone === "ok" ? "✓" : "!"}</span> {audit.text}<span className={o.sr}>: {audit.detail}</span></a> : null}{picked && ov ? <EntityMonthForm compact action="/control/merchant/overview" entities={shell.entities} entity={picked.entity} month={picked.month} label="Entity and month for the overview" /> : null}{picked ? <a className={o.btn} href={`/control/merchant/month-end?entity=${encodeURIComponent(picked.entity.id)}&month=${picked.month}`} data-testid="overview-report">Reconciliation report</a> : null}</div>
      </div>
      {picked && ov ? (
        <>
          <ul className={o.kpis} aria-label={`Key figures for ${picked.month}`} data-testid="overview-kpis">
            {kpis.map((k) => (
              <li key={k.key} className={o.kpi} data-testid={`kpi-${k.key}`}>
                <p className={o.kl}>{k.label}</p>
                <p className={o.kv}>{k.href ? <a href={k.href}>{k.value}</a> : k.value}</p>
                <p className={o.ks}>{k.sub}</p>
                {k.key === "matched" && bar.length ? (
                  <div className={o.mbar} title={matchedBarWords(bar)} aria-hidden="true" data-testid="kpi-matched-bar">
                    {bar.map((x) => <span key={x.key} className={o[`mb_${x.key}`]} style={{ width: `${x.basisPoints / 100}%` }} data-segment={x.key} />)}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <div className={o.grid2}>
            <section className={o.card} aria-labelledby="rbc-h">
              <div className={o.hd}><h2 className={o.hdT} id="rbc-h">Received by chain</h2><ReceivedLegend r={ov.received} /></div>
              <ReceivedChart r={ov.received} />
            </section>
            <section className={o.card} aria-labelledby="ebt-h">
              {/* B347 (mockup 01): the table starts right under the title row; "Export CSV" sits on that row, beside "View queue" */}
              <div className={o.hd}><h2 className={o.hdT} id="ebt-h">Exceptions by type</h2><span className={o.r}><a href="/control/merchant/exceptions" data-testid="overview-view-queue">View queue<span aria-hidden="true"> →</span></a>{can(ctx.role, "merchant_export") && ov.cockpit.exceptionsByType.length > 0 ? <> · <a href={`/api/control/merchant/exports/close-types?entity=${encodeURIComponent(picked.entity.id)}&month=${picked.month}`} download data-testid="export-overview-exceptions-csv">Export CSV</a></> : null}</span></div>
              {ov.cockpit.exceptionsByType.length === 0 ? <p className={o.empty} data-testid="overview-no-exceptions">No open exceptions for {picked.month}.</p> : (
                <table className={o.table} data-testid="overview-exceptions">
                  <thead><tr><th scope="col">Type</th><th scope="col" className={o.num}>Open</th><th scope="col" className={o.num}>Value ({cur})</th><th scope="col">Oldest</th></tr></thead>
                  <tbody>{ov.cockpit.exceptionsByType.map((g) => (
                    <tr key={g.type}>
                      {/* B307 (mockup 01): the type on one line in the card's ink, short as the Transactions chip; the full name on hover (a longer name ends in … rather than push the card wider) */}
                      <td className={o.typeCell}><a href={`/control/merchant/exceptions?type=${encodeURIComponent(g.type)}`} title={g.label}>{shortExceptionLabel(g.label)}</a></td>
                      <td className={o.num}><Mono>{g.count}</Mono></td>
                      <td className={o.num} data-testid="overview-exception-value">{((v) => <>{v.showAmount ? <Mono>{fmt(g.valueMinor).replace(`${cur} `, "")}</Mono> : <Mono>–</Mono>}{v.note ? <span className={o.muted}> {v.note}</span> : null}</>)(groupValueCell(g))}</td>
                      {/* B411 (mockup 01 "Exceptions by type": Oldest is a short left-aligned age in the secondary text, `.sub`, not a figure) */}
                      <td className={o.age} data-testid="overview-exception-oldest">{ov.cockpit.oldestOpenedAt[g.type] ? `${ageDays(ov.cockpit.oldestOpenedAt[g.type], ref)} d` : "–"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </section>
          </div>
          <section className={`${o.card} ${o.wide}`} aria-labelledby="con-h">
            <div className={o.hd}><h2 className={o.hdT} id="con-h">Connectors</h2><span className={o.r}>Read-only · Clearline never holds keys or moves funds{can(ctx.role, "merchant_export") && picked && ov.connectors.length > 0 ? <> · <a href={`/api/control/merchant/exports/overview-connectors?entity=${encodeURIComponent(picked.entity.id)}&month=${picked.month}`} download data-testid="export-overview-connectors-csv">Export CSV</a></> : null}</span></div>
            <div className={o.scroll} tabIndex={0} role="region" aria-label="Connectors table, scrolls sideways">
              <table className={`${o.table} ${o.con}`} data-testid="overview-connectors">
                <thead><tr><th scope="col">Source</th><th scope="col">Type</th><th scope="col" className={o.num}>Wallets</th><th scope="col" className={o.num}>Last block / file</th><th scope="col" className={o.num}>Lag</th><th scope="col">Confirmation depth</th><th scope="col" className={o.num}>Events in {picked.month}</th><th scope="col">Status</th></tr></thead>
                <tbody>{ov.connectors.map((r) => (
                  <tr key={r.key} data-testid={`connector-${r.key}`}>
                    {/* B221 (mockup 01): a chain's row starts with its round letter mark, as on Transactions; a file's row has none */}
                    <td className={o.oneLine}>{isNetwork(r.key) ? <ChainBadge network={r.key} label={r.source} /> : r.source}</td><td className={`${o.muted} ${o.oneLine}`}>{r.type}</td>
                    <td className={o.num}>{r.wallets == null && r.deposits ? <a href="/control/merchant/wallets?tab=deposit" data-testid={`connector-${r.key}-deposits`} title="No wallet listed on this chain: payments arrived on these deposit addresses">{depositWords(r.deposits)}</a> : <Mono>{r.wallets ?? "–"}</Mono>}</td>
                    <td className={o.num}><Mono>{r.lastBlock}</Mono></td>
                    <td className={o.num}><Mono>{r.lag}</Mono></td>
                    {/* B400 (mockup 01): type and depth each on one line ("finalized checkpoint + 12 blocks" wrapped at 1440 px) */}
                    <td className={`${o.muted} ${o.oneLine}`}>{r.depth}</td>
                    <td className={o.num}><Mono>{r.events ?? "–"}</Mono></td>
                    {/* B415 (mockup 01 Status: "● Synced"): a dot and one short word; a read's time or a file's date stays in the title */}
                    <td><SyncChip status={r.status} tone={r.tone} testId={`connector-${r.key}-status`} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        </>
      ) : <p className={o.empty} data-testid="overview-no-entity">No entity with data yet. Upload files or connect a wallet to see this month&rsquo;s figures.</p>}

      <h2 className={s.h2}>How Clearline works</h2>
      <p className={s.lede}>Every stablecoin payment leaves five records in five places. Clearline puts them side by side for each payment, explains every difference in plain English, and asks a person only where the records disagree. It is read-only: it never holds, sends or converts money.</p>
      <FreshnessStrip provider={fresh.provider} bank={fresh.bank} chain={dataAsOf(shell.entities)} />
      {can(ctx.role, "merchant_upload") ? <p><a className={m.cta} href="/control/merchant/uploads" data-testid="overview-upload-files">Upload files</a> <a href="/control/merchant/getting-started">How to get started</a></p> : null}

      <section className={s.section} aria-labelledby="flow-h">
        <h2 className={s.h2} id="flow-h">The five records of one payment</h2>
        <ol className={m.flow} data-testid="overview-flow">
          {STEPS.map((x, i) => (
            <li className={m.flowStep} key={x.key}>
              <p className={m.flowNum} aria-hidden="true">{i + 1}</p>
              <h3 className={m.flowTitle}>{x.title}</h3>
              <p className={s.small}><strong>From:</strong> {x.from}</p>
              <p className={s.small}>{x.what}</p>
              <p className={s.small}><span className={m.flowCount}>{n(c[x.key])}</span> {shell.dataMode === "sample_company" ? "on file · fictional sample data" : x.independent ? "on file · independent evidence" : "on file · not independent"}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className={s.section} aria-labelledby="decide-h">
        <h2 className={s.h2} id="decide-h">What Clearline decides</h2>
        <div className={s.panel}>
          <p>An amount alone never closes a match. Each payment gets one of four results, with the rule that decided it; the person who prepares a write-off or a resolution never approves it.</p>
          <ul className={m.decisions}>
            {(["matched", "matched_with_difference", "suggested_for_review", "exception"] as const).map((d) => (
              <li key={d}><DecisionChip decision={d} /> <span className={m.flowCount}>{n(c.decisions[d] ?? 0)}</span>{evaluated ? <span className={s.small}> of {n(evaluated)} evaluated</span> : null}</li>
            ))}
          </ul>
          <ul className={m.decisions} aria-label="Bank evidence, shown apart from the decisions" data-testid="overview-evidence">
            {(["none", "imported_two_person_confirmed"] as const).map((lvl) => (
              <li key={lvl}><EvidenceChip level={lvl} label={BANK_EVIDENCE_SHORT[lvl]} /> <span className={m.flowCount}>{n(c.bankEvidence[lvl] ?? 0)}</span></li>
            ))}
          </ul>
          <p className={s.small}>Bank evidence is shown apart from the match: a payment is matched by its chain, provider and invoice records; nothing is bank-authenticated yet. Every exception has an owner, a reason and a next step.</p>
        </div>
      </section>

      <section className={s.section} aria-labelledby="start-h">
        <h2 className={s.h2} id="start-h">{demo ? "The demo" : tour ? "Guided tour" : "Start here"}</h2>
        {demo ? (
          <div className={s.panel}>
            <p>Northwind Travel (demo) takes stablecoin payments through Provider P (demo) in Singapore (SGD and a USD account) and the UAE (AED). The data covers the 30 days to {DEMO_LAST_DAY}; the demo&rsquo;s today is {DEMO_TODAY}, and its files are on the Uploads page. Everything is fictional.</p>
            <ol className={`${s.small} ${m.journey}`}>
              <li>The <a href={`/control/merchant?date=${DEMO_LAST_DAY}`}>daily report</a> for yesterday, then the <a href="/control/merchant/payments">payments</a>.</li>
              <li>One payment end to end: <a href="/control/merchant/payments/BK-24823">BK-24823</a>, and its <a href="/control/merchant/exceptions/EX-BK-24823">exception</a>.</li>
              <li>A batch bridge: <a href="/control/merchant/batches/B-1125-SGD">B-1125-SGD</a>, from the merchant&rsquo;s day to the bank credit.</li>
              <li>A partial payment across two chains: <a href="/control/merchant/payments/BK-25102">BK-25102</a>.</li>
              <li><a href="/control/merchant/month-end">Month-end</a>, the <a href="/control/merchant/accounting">accounting export</a> and the <a href="/control/merchant/evidence">evidence packs</a>.</li>
              <li>Today&rsquo;s files on <a href="/control/merchant/uploads">Uploads</a>, then reconcile.</li>
            </ol>
            <p><a className={m.cta} href={`/control/merchant?date=${DEMO_LAST_DAY}`} data-testid="start-demo">Start demo</a></p>
          </div>
        ) : tour ? (
          // B273: the guided tour of the sample company (the public demo); each stop is a filtered page, never a record id
          <ol className={m.tour} data-testid="sample-tour" aria-label="Guided tour of the demo workspace">
            {tour.map((x, i) => (
              <li key={x.key} className={m.tourStop} data-testid={`tour-${x.key}`}>
                <p className={m.tourNum} aria-hidden="true">{i + 1}</p>
                <h3 className={m.flowTitle}>{x.title}</h3>
                <p className={s.small}>{x.what}</p>
                <p className={s.small}><a href={x.href}>{x.cta}</a></p>
              </li>
            ))}
          </ol>
        ) : (
          <p><a className={m.cta} href="/control/merchant" data-testid="start-demo">Open the daily report</a></p>
        )}
      </section>
    </>
  );
}
