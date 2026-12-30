import type { Metadata } from "next";
import { can } from "@/server/authz";
import { listTradeCases } from "@/server/trade";
import { tradeMember } from "@/server/trade-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { Chip, DataChip, Empty } from "@/components/merchant/ui";
import { StaticTable } from "@/components/merchant/StaticTable";
import { NewCaseForm } from "@/components/trade/forms";
import { PAID_LABELS, type PaidState } from "@/lib/trade/paid";

export const metadata: Metadata = { title: "Trade cases" };

export default async function TradeCasesPage() {
  const { ctx, shell } = await tradeMember();
  const cases = await listTradeCases(ctx);
  return (
    <>
      <h1 className={s.title}>Trade cases</h1>
      {shell.dataMode === "sample_company" ? <p className={s.row} data-testid="trade-sample-label"><DataChip label={shell.label} /><span className={s.small}>Fictional trade cases: Wool World Pty Ltd (fictional exporter) and CoatsRUs Pte Ltd (fictional importer), credit issued by Dragon Bank (fictional).</span></p> : null}
      <p className={s.lede}>Each trade case links one documentary trade end to end: the letter of credit&apos;s terms, the presented documents, the possible discrepancies Clearline found between them, the examiner&apos;s decisions, and the payments. Clearline never declares a presentation compliant and does not move money; a document examiner decides.</p>
      <section className={s.section} aria-labelledby="cases">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="cases">Cases ({cases.length})</h2>
          {/* B190: the same cases, newest first; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && cases.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/trade-cases" download data-testid="export-trade-cases-csv">Export CSV</a> : null}
        </div>
        {cases.length === 0 ? <Empty>No trade cases yet.</Empty> : (
          <StaticTable label="Trade cases" testId="trade-cases" columnsKey={`clearline:trade-cases:columns:${ctx.orgId}:${ctx.userId}`} columns={[
            { id: "ref", header: "Reference", rowHeader: true, sortable: true },
            // B321 (mockup 02: every column whole at 1440 px): the parties wrap between words (B285's fitCell) and the case title
            // ends in "…" with the whole title on hover, so "Possible discrepancies" and "Paid" are no longer cut at the card's edge
            { id: "parties", header: "Exporter → importer", className: m.fitCell },
            { id: "amount", header: "Credit amount", numeric: true },
            { id: "expiry", header: "Expiry", sortable: true },
            { id: "findings", header: "Possible discrepancies", numeric: true, sortable: true },
            { id: "paid", header: "Paid" },
          ]} rows={cases.map((c) => ({
            key: c.id, testId: `trade-case-${c.reference}`,
            sort: { ref: c.reference, expiry: c.expiryDate, findings: c.openFindings },
            filter: `${c.reference} ${c.title} ${c.exporter ?? ""} ${c.importer ?? ""}`,
            cells: {
              // B320 (list style of mockup 02: "INV-20481" plain monospace ink): the reference is the row's link without the accent and
              // underline; B312's inline-block `a.id` keeps it outside axe's link-in-text-block rule though a title line sits under it.
              // B321: the title is clipped to one line by m.caseTitle (full title on hover)
              ref: <><a className={x.id} href={`/control/merchant/trade/${c.id}`} title={c.reference}>{c.reference}</a><br /><span className={`${s.small} ${m.caseTitle}`} title={c.title}>{c.title}</span></>,
              parties: c.exporter || c.importer ? `${c.exporter ?? "—"} → ${c.importer ?? "—"}` : "—",
              amount: c.amount ?? "No terms yet",
              expiry: c.expiryDate ?? "—",
              findings: c.findings === 0 ? "0" : <>{c.openFindings} open of {c.findings}</>,
              paid: c.paid ? <Chip tone={c.paid === "paid" ? "ok" : c.paid === "unpaid" ? "plain" : "amber"} wrap>{PAID_LABELS[c.paid as PaidState]}</Chip> : "—",
            },
          }))} />
        )}
      </section>
      {can(ctx.role, "trade_prepare") ? (
        <section className={s.section} aria-labelledby="new">
          <h2 className={s.h2} id="new">Open a trade case</h2>
          <NewCaseForm />
        </section>
      ) : null}
    </>
  );
}
