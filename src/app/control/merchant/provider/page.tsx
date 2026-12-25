import type { Metadata } from "next";
import { providerMerchants } from "@/server/provider";
import { providerMember } from "@/server/merchant-page";
import { pageNow } from "@/server/demo-build";
import s from "@/components/control/control.module.css";
import mm from "@/components/merchant/merchant.module.css";
import { Chip, Empty, age } from "@/components/merchant/ui";
import { when } from "@/components/control/ui";
import { EXCEPTION_RATE_DEFINITION, rateText } from "@/lib/clearline/merchant/exception-rate";
import { StaticTable } from "@/components/merchant/StaticTable";
import g2 from "@/components/merchant/screens-g2.module.css";
import { ACCESS_WORDS } from "@/lib/clearline/merchant/provider-merchants-csv";

export const metadata: Metadata = { title: "Merchants" };

export default async function ProviderMerchantsPage() {
  const { ctx, shell } = await providerMember();
  const p = await providerMerchants(ctx);
  const now = pageNow(shell.dataMode); // demo build: the demo clock for a demo organisation
  return (
    <>
      <div className={mm.titleRow}>
        <h1 className={s.title}>Merchants</h1>
        {/* B155: the same rows as this table, aggregates only */}
        {p.merchants.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${mm.exportLink}`} href="/api/control/merchant/exports/provider-merchants" download data-testid="export-provider-merchants-csv">Export CSV</a> : null}
      </div>
      <p className={s.lede}>Health of every merchant you serve, as aggregates. You see a merchant&rsquo;s payments only if that merchant&rsquo;s Admin has granted your organisation full access.</p>
      {p.merchants.length === 0 ? <Empty>No merchants are onboarded yet.</Empty> : (
        // B195: a StaticTable like every other list (sort, filter, hide a column, kept per person, pages of 50); the
        // server's order by name (the Export CSV's order) until someone sorts
        <div role="region" aria-label="Merchants table" tabIndex={0} className={g2.region}>
          <StaticTable label="Merchants" filterLabel="Filter merchants" testId="provider-merchants" pageSize={50}
            columnsKey={`clearline:provider-merchants:columns:${ctx.orgId}:${ctx.userId}`}
            columns={[
              { id: "merchant", header: "Merchant", sortable: true, hideable: false, rowHeader: true },
              { id: "payments", header: "Payments", numeric: true, sortable: true },
              { id: "autoMatch", header: "Auto-match rate", numeric: true, sortable: true },
              { id: "per100", header: "Exceptions per 100 payments", numeric: true, sortable: true },
              { id: "notTied", header: "Batch not tied", numeric: true, sortable: true },
              { id: "oldest", header: "Oldest open exception", sortable: true },
              { id: "ingestion", header: "Last ingestion", sortable: true },
              { id: "access", header: "Access", sortable: true, hideable: false },
            ]}
            rows={p.merchants.map((m) => ({
              key: m.merchantOrgId, testId: "merchant-row",
              // oldest open exception: the oldest first in ascending order; none open sorts last
              sort: {
                merchant: m.name, payments: m.payments, autoMatch: m.autoMatchRatePct, per100: m.exceptionsPer100,
                notTied: m.exceptionRate.openBatchNotTied, oldest: m.oldestOpenExceptionAt, ingestion: m.lastIngestionAt,
                access: ACCESS_WORDS[m.grantScope],
              },
              cells: {
                merchant: m.name,
                payments: m.payments,
                autoMatch: m.autoMatchRatePct === null ? "—" : `${m.autoMatchRatePct}%`,
                per100: <span data-testid="merchant-per100">{rateText(m.exceptionsPer100)}</span>,
                notTied: <span data-testid="merchant-batch-not-tied">{m.exceptionRate.openBatchNotTied} <span className={s.small}>({rateText(m.exceptionRate.batchNotTiedPer100)} per 100)</span></span>,
                oldest: m.oldestOpenExceptionAt ? <>{age(m.oldestOpenExceptionAt, now)} <span className={s.small}>({when(m.oldestOpenExceptionAt)})</span></> : <span className={s.muted}>None open</span>,
                ingestion: when(m.lastIngestionAt),
                access: m.grantScope === "full"
                  ? <><Chip tone="info">Full access granted</Chip><br /><a href={`/control/merchant/provider/merchants/${m.merchantOrgId}`}>View payments</a></>
                  : <Chip testId="aggregates-only">Aggregates only</Chip>,
              },
            }))} />
        </div>
      )}
      <p className={s.small}>Auto-match rate: payments matched without a person (matched, or matched with an explained difference). {EXCEPTION_RATE_DEFINITION}</p>
    </>
  );
}
