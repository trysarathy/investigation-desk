import type { Metadata } from "next";
import { orNotFound } from "@/server/control-page";
import { AccessDenied } from "@/server/tenant";
import { providerMerchantPayments } from "@/server/provider";
import { providerMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import mm from "@/components/merchant/merchant.module.css";
import g2 from "@/components/merchant/screens-g2.module.css";
import { DecisionChip, Empty, EvidenceChip } from "@/components/merchant/ui";
import { StaticTable } from "@/components/merchant/StaticTable";
import { DECISION_WORDS } from "@/lib/clearline/merchant/provider-merchant-payments-csv";

export const metadata: Metadata = { title: "Merchant payments" };

export default async function ProviderMerchantPaymentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { ctx } = await providerMember();
  const id = (await params).id;
  let r: Awaited<ReturnType<typeof providerMerchantPayments>>;
  try { r = await orNotFound(providerMerchantPayments(ctx, id)); } catch (e) {
    if (e instanceof AccessDenied && e.status === 403) {
      return (
        <>
          <p className={s.small}><a href="/control/merchant/provider">← Merchants</a></p>
          <h1 className={s.title}>Payments not available</h1>
          <p className={s.warnBox} role="alert" data-testid="no-grant">This merchant has not granted your organisation full access. You see its aggregates only.</p>
        </>
      );
    }
    throw e;
  }
  return (
    <>
      <p className={s.small}><a href="/control/merchant/provider">← Merchants</a></p>
      <div className={mm.titleRow}>
        <h1 className={s.title}>{r.merchant.name}: payments</h1>
        {/* B158: the same rows as this table, only under the merchant's full grant */}
        {r.payments.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${mm.exportLink}`} href={`/api/control/merchant/exports/provider-merchant-payments/${encodeURIComponent(r.merchant.id)}`} download data-testid="export-merchant-payments-csv">Export CSV</a> : null}
      </div>
      <p className={s.lede}>Read-only, under the full access this merchant&rsquo;s Admin granted. The merchant can take it back at any time.</p>
      {r.payments.length === 0 ? <Empty>This merchant has no payments yet.</Empty> : (
        // B196: a StaticTable like every other list (sort, filter, hide a column, kept per person, pages of 50); the
        // server's order by order id (the Export CSV's order) until someone sorts
        <div role="region" aria-label="Merchant payments table" tabIndex={0} className={g2.region}>
          <StaticTable label="Merchant payments" filterLabel="Filter payments" testId="provider-merchant-payments" pageSize={50}
            columnsKey={`clearline:provider-merchant-payments:columns:${ctx.orgId}:${ctx.userId}`}
            columns={[
              { id: "order", header: "Order", sortable: true, hideable: false, rowHeader: true, className: s.mono },
              { id: "explanation", header: "Explanation", sortable: true },
              { id: "rule", header: "Rule", sortable: true, className: s.mono },
              { id: "evidence", header: "Bank evidence", sortable: true },
            ]}
            rows={r.payments.map((p) => ({
              key: p.orderId, testId: "merchant-payment-row",
              sort: {
                order: p.orderId, explanation: DECISION_WORDS[p.decision] ?? p.decision, rule: p.ruleId,
                evidence: `${p.bankEvidenceLabel}${p.settled ? " · settled" : ""}`,
              },
              cells: {
                order: p.orderId,
                explanation: <DecisionChip decision={p.decision} />,
                rule: p.ruleId,
                evidence: <><EvidenceChip level={p.bankEvidence} label={p.bankEvidenceLabel} />{p.settled ? " · settled" : ""}</>,
              },
            }))} />
        </div>
      )}
    </>
  );
}
