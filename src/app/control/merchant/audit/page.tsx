import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can } from "@/server/authz";
import { auditorView } from "@/server/auditor";
import { merchantPage } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { Empty } from "@/components/merchant/ui";
import { StaticTable } from "@/components/merchant/StaticTable";
import g2 from "@/components/merchant/screens-g2.module.css";

export const metadata: Metadata = { title: "Audit" };

/** The Auditor's only page: its period, its entities and the period's evidence packs. Read-only; downloads are audited. */
export default async function AuditPage() {
  const { ctx } = await merchantPage();
  if (!can(ctx.role, "audit_download")) notFound();
  const v = await auditorView(ctx);
  const g = v.grant;
  const ev = (q: string, f: string) => `/api/control/audit/evidence?${q}&format=${f}`;
  return (
    <>
      <h1 className={s.title}>Audit</h1>
      <p className={s.lede} data-testid="audit-grant">Read-only access to {g.periodStart} – {g.periodEnd}{ctx.entityScope !== null ? ` for ${ctx.entityScope.join(", ") || "no entity"}` : ""}, until {g.expiresAt.slice(0, 16).replace("T", " ")} UTC. Every download is recorded in the audit history.</p>
      <section className={s.section} aria-labelledby="months">
        <h2 className={s.h2} id="months">Evidence packs by month</h2>
        {v.entities.length === 0 ? <Empty>No entity is visible to you.</Empty> : (
          <ul className={s.small}>{v.entities.flatMap((e) => g.months.map((m) => (
            <li key={`${e.id}-${m}`}>{e.name} ({e.id}), {m}: <a href={ev(`entity=${encodeURIComponent(e.id)}&month=${m}`, "pdf")}>PDF</a> · <a href={ev(`entity=${encodeURIComponent(e.id)}&month=${m}`, "csv")}>CSV</a> · <a href={ev(`entity=${encodeURIComponent(e.id)}&month=${m}`, "json")}>JSON</a></li>
          )))}</ul>
        )}
      </section>
      <section className={s.section} aria-labelledby="pays">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="pays">Payments in the period ({v.payments.length})</h2>
          {/* B152: the same list, in the same order, the grant's period and entities only; audited */}
          {v.payments.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/audit/payments" download data-testid="export-audit-payments-csv">Export CSV</a> : null}
        </div>
        {v.payments.length === 0 ? <Empty>No payment in this period.</Empty> : (
          // B193: a StaticTable like every other list (sort, filter, hide a column, kept per person, pages of 50); the
          // grant's own order (the Export CSV's order) until the Auditor sorts
          <div role="region" aria-label="Payments in the period" tabIndex={0} className={g2.region}>
            <StaticTable label="Payments in the period" filterLabel="Filter payments" testId="audit-payments" pageSize={50}
              columnsKey={`clearline:audit-payments:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "payment", header: "Payment", sortable: true, hideable: false, rowHeader: true },
                { id: "entity", header: "Entity", sortable: true },
                { id: "decision", header: "Decision", sortable: true },
                { id: "bank", header: "Bank evidence", sortable: true },
                { id: "pack", header: "Evidence pack", hideable: false },
              ]}
              rows={v.payments.map((p) => {
                const decision = p.decision.replace(/_/g, " ");
                return {
                  key: p.orderId, testId: "audit-payment-row",
                  sort: { payment: p.orderId, entity: p.entityId, decision, bank: p.bankEvidence },
                  cells: {
                    payment: <span className={s.mono}>{p.orderId}</span>,
                    entity: p.entityId,
                    decision,
                    bank: p.bankEvidence,
                    pack: <><a href={ev(`order=${encodeURIComponent(p.orderId)}`, "pdf")}>PDF</a> · <a href={ev(`order=${encodeURIComponent(p.orderId)}`, "json")}>JSON</a></>,
                  },
                };
              })} />
          </div>
        )}
      </section>
    </>
  );
}
