import type { Metadata } from "next";
import { providerMerchants } from "@/server/provider";
import { providerMember } from "@/server/merchant-page";
import { pageNow } from "@/server/demo-build";
import s from "@/components/control/control.module.css";
import mm from "@/components/merchant/merchant.module.css";
import { Chip, Empty, age } from "@/components/merchant/ui";
import { when } from "@/components/control/ui";
import { EXCEPTION_RATE_DEFINITION, rateText } from "@/lib/clearline/merchant/exception-rate";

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
        <div className={s.tableWrap} role="region" aria-label="Merchants table" tabIndex={0}>
          <table className={`${s.table} ${mm.wideTable}`}>
            <thead><tr><th scope="col">Merchant</th><th scope="col" className={s.num}>Payments</th><th scope="col" className={s.num}>Auto-match rate</th><th scope="col" className={s.num}>Exceptions per 100 payments</th><th scope="col" className={s.num}>Batch not tied</th><th scope="col">Oldest open exception</th><th scope="col">Last ingestion</th><th scope="col">Access</th></tr></thead>
            <tbody>{p.merchants.map((m) => (
              <tr key={m.merchantOrgId} data-testid="merchant-row">
                <td>{m.name}</td>
                <td className={s.num}>{m.payments}</td>
                <td className={s.num}>{m.autoMatchRatePct === null ? "—" : `${m.autoMatchRatePct}%`}</td>
                <td className={s.num} data-testid="merchant-per100">{rateText(m.exceptionsPer100)}</td>
                <td className={s.num} data-testid="merchant-batch-not-tied">{m.exceptionRate.openBatchNotTied} <span className={s.small}>({rateText(m.exceptionRate.batchNotTiedPer100)} per 100)</span></td>
                <td>{m.oldestOpenExceptionAt ? <>{age(m.oldestOpenExceptionAt, now)} <span className={s.small}>({when(m.oldestOpenExceptionAt)})</span></> : <span className={s.muted}>None open</span>}</td>
                <td>{when(m.lastIngestionAt)}</td>
                <td>{m.grantScope === "full"
                  ? <><Chip tone="info">Full access granted</Chip><br /><a href={`/control/merchant/provider/merchants/${m.merchantOrgId}`}>View payments</a></>
                  : <Chip testId="aggregates-only">Aggregates only</Chip>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className={s.small}>Auto-match rate: payments matched without a person (matched, or matched with an explained difference). {EXCEPTION_RATE_DEFINITION}</p>
    </>
  );
}
