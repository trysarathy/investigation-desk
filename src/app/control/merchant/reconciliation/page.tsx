import type { Metadata } from "next";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import { reconciliationWorkbench } from "@/server/workbench";
import { Workbench } from "@/components/merchant/workbench";
import { invoiceSourceNote, toleranceSummary } from "@/lib/clearline/merchant/workbench";
import { one } from "@/components/merchant/ui";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/workbench.module.css";

export const metadata: Metadata = { title: "Reconciliation" };

/** v4 M3b (mockup 04-reconciliation-dark): unmatched payments beside open invoices, compared before a person proposes. */
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx } = await merchantMember();
  const sp = await searchParams;
  const v = await reconciliationWorkbench(ctx);
  const wanted = one(sp.entity);
  const entity = v.entities.some((e) => e.id === wanted) ? wanted! : null;
  const inEntity = (id: string | null) => !entity || id === entity;
  const payments = v.payments.filter((p) => inEntity(p.entityId)), invoices = v.invoices.filter((i) => inEntity(i.entityId));
  const suggestions = v.suggestions.filter((x) => payments.some((p) => p.key === x.key));
  const tolerance = toleranceSummary(v.policies, v.entities, entity);
  const n = (k: number, word: string) => `${k.toLocaleString("en-US")} ${word}${k === 1 ? "" : "s"}`;
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Workspace / Reconciliation</p>
      <div className={m.titleRow}>
        <h1 className={s.title} aria-describedby="workbench-about"><span className={w.titleText}>Reconciliation workbench</span> <span className={w.count} data-testid="workbench-count"><span className={w.phrase}>{n(payments.length, "unmatched payment")}</span> · <span className={w.phrase}>{n(invoices.length, "open invoice")}</span></span></h1>
        <div className={w.headActions}>
          {tolerance ? <a className={`${s.button} ${s.buttonSecondary}`} href="/control/merchant/settings?tab=rules#policy" data-testid="workbench-tolerance" title="The matching policy in Settings">Tolerance: {tolerance}</a> : null}
          {can(ctx.role, "merchant_export") && payments.length + invoices.length > 0 ? <a className={`${s.button} ${s.buttonSecondary}`} href={`/api/control/merchant/exports/reconciliation${entity ? `?entity=${encodeURIComponent(entity)}` : ""}`} download data-testid="export-reconciliation-csv">Export CSV</a> : null}
          <a className={`${s.button} ${s.buttonSecondary}`} href="#suggested" data-testid="workbench-suggestions">Suggested matches ({suggestions.length.toLocaleString("en-US")})</a>
        </div>
      </div>
      {/* B357 (mockup 04-reconciliation: the two lists start right under the title, with no paragraph between): the
          explanation stays for screen readers as the heading's description, out of sight */}
      <p id="workbench-about" className={m.srOnly} data-testid="workbench-about">Pick a payment and the invoice it settles, see the difference, then propose the match. A second person approves it before anything changes.</p>
      {v.entities.length > 1 ? (
        <nav aria-label="Entity">
          <ul className={m.typeChips}>
            <li><a href="/control/merchant/reconciliation" aria-current={entity ? undefined : "page"} className={m.chip}>All entities</a></li>
            {v.entities.map((e) => <li key={e.id}><a href={`/control/merchant/reconciliation?entity=${encodeURIComponent(e.id)}`} aria-current={entity === e.id ? "page" : undefined} className={m.chip}>{e.name}</a></li>)}
          </ul>
        </nav>
      ) : null}
      <Workbench payments={payments} invoices={invoices} suggestions={suggestions} policies={v.policies} entities={v.entities} canPropose={v.canPropose} sourceNote={invoiceSourceNote(invoices, new Date())} />
    </>
  );
}
