import type { Metadata } from "next";
import { providerPilotMetrics } from "@/server/provider";
import { providerMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { Empty } from "@/components/merchant/ui";
import { EXCEPTION_RATE_DEFINITION, rateText } from "@/lib/clearline/merchant/exception-rate";
import { StaticTable } from "@/components/merchant/StaticTable";
import g2 from "@/components/merchant/screens-g2.module.css";

export const metadata: Metadata = { title: "Pilot metrics" };

export default async function ProviderPilotPage() {
  const { ctx } = await providerMember();
  const p = await providerPilotMetrics(ctx);
  const t = p.total;
  const one = p.merchants.length === 1 ? p.merchants[0] : null;
  const median = one ? one.medianMinutesToResolve : null;
  const fmtMin = (v: number) => (v >= 120 ? `${Math.round((v / 60) * 10) / 10} h` : `${v} min`);
  return (
    <>
      <h1 className={s.title}>Pilot metrics</h1>
      <p className={s.lede}>How the pilot is going across your merchants, as aggregates computed from their reconciled data. Each merchant&rsquo;s team reviews a sample of automatic matches and may log the minutes they spend; you see the totals, never their records.</p>
      <ul className={m.kpis} aria-label="Totals">
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-auto">{t.autoMatchedPct === null ? "—" : `${t.autoMatchedPct}%`}</span><span className={m.kpiLabel}>Matched automatically ({t.payments} payments)</span></li>
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-wrong">{t.reviewed === 0 ? "Not measured yet" : `${t.reviewedWrong} of ${t.reviewed}`}</span><span className={m.kpiLabel}>Wrong matches in the reviewed sample{t.reviewed === 0 ? ": no merchant has reviewed a sampled match yet (0 reviewed), so there is no rate to show" : ` (${t.reviewed} reviewed)`}</span></li>
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-per100">{rateText(t.exceptionsPer100)}</span><span className={m.kpiLabel}>Exceptions still open per 100 reconciled payments ({t.exceptionRate.openExceptions} open, {t.exceptionRate.reconciledPayments} payments){t.exceptionsPer100 === null ? ": no reconciled payment yet" : ""}</span></li>
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-batch-not-tied">{t.exceptionRate.openBatchNotTied}</span><span className={m.kpiLabel}>Batch not tied, still open ({rateText(t.exceptionRate.batchNotTiedPer100)} per 100 reconciled payments; not in the rate above)</span></li>
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-median">{median === null ? (one ? "None resolved yet" : "Per merchant") : fmtMin(median)}</span><span className={m.kpiLabel}>Median time to resolve an exception{one ? "" : " (a median is not added across merchants; see the table)"}</span></li>
        <li className={m.kpi}><span className={m.kpiValue} data-testid="total-tied">{t.batchesTied} of {t.batches}</span><span className={m.kpiLabel}>Batches tied to the cent</span></li>
        <li className={m.kpi}><span className={m.kpiValue}>{t.minutesLogged}</span><span className={m.kpiLabel}>Minutes logged by merchant teams</span></li>
      </ul>
      <section className={s.section} aria-labelledby="per-merchant">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="per-merchant">Per merchant</h2>
          {/* B156: the same rows as this table, aggregates only */}
          {p.merchants.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/provider-pilot" download data-testid="export-provider-pilot-csv">Export CSV</a> : null}
        </div>
        {p.merchants.length === 0 ? <Empty>No merchants yet.</Empty> : (
          // B198: a StaticTable like every other list (sort, filter, hide a column kept per organisation and person, pages
          // of 50); the server's order (the Export CSV's order) until someone sorts. Nine columns of numbers: the table keeps
          // its B156 minimum width and the region scrolls sideways instead of squeezing the merchant name.
          <div role="region" aria-label="Pilot metrics per merchant table" tabIndex={0} className={`${g2.region} ${m.widePilot}`}>
            <StaticTable label="Pilot metrics per merchant" filterLabel="Filter merchants" testId="provider-pilot-table" pageSize={50}
              columnsKey={`clearline:provider-pilot:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "merchant", header: "Merchant", sortable: true, hideable: false, rowHeader: true },
                { id: "payments", header: "Payments", numeric: true, sortable: true },
                { id: "auto", header: "Matched automatically", numeric: true, sortable: true },
                { id: "wrong", header: "Wrong in reviewed sample", numeric: true, sortable: true },
                { id: "per100", header: "Exceptions per 100", numeric: true, sortable: true },
                { id: "notTied", header: "Batch not tied", numeric: true, sortable: true },
                { id: "median", header: "Median time to resolve", numeric: true, sortable: true },
                { id: "tied", header: "Batches tied", numeric: true, sortable: true },
                { id: "minutes", header: "Minutes logged", numeric: true, sortable: true },
              ]}
              rows={p.merchants.map((x) => ({
                key: x.merchantOrgId, testId: "pilot-merchant-row",
                // numbers sort as numbers; "not measured yet" (null) sorts last
                sort: {
                  merchant: x.name, payments: x.payments, auto: x.autoMatchedPct, wrong: x.reviewed === 0 ? null : x.reviewedWrong,
                  per100: x.exceptionsPer100, notTied: x.exceptionRate.openBatchNotTied, median: x.medianMinutesToResolve,
                  tied: x.batchesTied, minutes: x.minutesLogged,
                },
                cells: {
                  merchant: x.name,
                  payments: x.payments,
                  auto: x.autoMatchedPct === null ? "—" : `${x.autoMatchedPct}%`,
                  wrong: x.reviewed === 0 ? "None reviewed yet" : `${x.reviewedWrong} of ${x.reviewed}`,
                  per100: rateText(x.exceptionsPer100),
                  notTied: x.exceptionRate.openBatchNotTied,
                  median: x.medianMinutesToResolve === null ? "No exception resolved yet" : fmtMin(x.medianMinutesToResolve),
                  tied: `${x.batchesTied} of ${x.batches}`,
                  minutes: x.minutesLogged,
                },
              }))} />
          </div>
        )}
      </section>
      <p className={s.small}>How each number is computed: matched automatically = matched, or matched with an explained difference, without a person. Wrong matches = the sampled automatic matches a merchant reviewer marked wrong, out of those reviewed. {EXCEPTION_RATE_DEFINITION} Batches tied: distinct settlement batches named on reconciled payments, and those tied to the cent. Median time to resolve: from an exception opening to its approved resolution or its closing by a later reconciliation.</p>
    </>
  );
}
