/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every page is a full load rendered on the server from the database */
import { Fragment } from "react";
import type { Metadata } from "next";
import { can } from "@/server/authz";
import { orNotFound } from "@/server/control-page";
import { tradeCaseDetail } from "@/server/trade";
import { tradeMember } from "@/server/trade-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import tr from "@/components/trade/trade.module.css";
import { FlashMessage } from "@/components/control/forms";
import { Chip, DataChip, Empty } from "@/components/merchant/ui";
import { CopyButton } from "@/components/ui";
import { CrossCheckForm, DecisionForm, DocumentForm, ManualTermsForm, Mt700Form, PartyForm, PaymentLinkForm } from "@/components/trade/forms";
import { displayTradeAmount } from "@/lib/trade/money";
import { PAID_LABELS } from "@/lib/trade/paid";
import { DOCUMENT_FIELDS, DOCUMENT_LABELS, PARTY_ROLE_LABELS, type DocumentType } from "@/lib/trade/types";

export const metadata: Metadata = { title: "Trade case" };

const SOURCE = (src: string) => (src === "lc" ? "Letter of credit" : DOCUMENT_LABELS[src as DocumentType] ?? src);
const yesNo = (v: boolean | null) => (v === null ? "Not stated" : v ? "Allowed" : "Not allowed");
const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const SEVERITY: Record<string, "warn" | "amber" | "plain"> = { high: "warn", medium: "amber", low: "plain" };

export default async function TradeCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { ctx, shell } = await tradeMember();
  const d = await orNotFound(tradeCaseDetail(ctx, decodeURIComponent((await params).id)));
  const prepare = can(ctx.role, "trade_prepare");
  const examine = can(ctx.role, "trade_examine");
  const uploadedSome = d.uploaders.includes(ctx.userId);
  const t = d.terms;
  const open = d.findings.filter((f) => !f.decision).length;
  const versions = new Map<string, typeof d.documents>();
  for (const x of d.documents) versions.set(x.type, [...(versions.get(x.type) ?? []), x]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <p className={s.small}><a href="/control/merchant/trade">← All trade cases</a></p>
      <h1 className={s.title}>Trade case {d.case.reference}</h1>
      {shell.dataMode === "sample_company" ? <p className={s.row} data-testid="trade-sample-label"><DataChip label={shell.label} /><span className={s.small}>A fictional trade case of the sample company.</span></p> : null}
      <p className={s.lede}>{d.case.title} · opened by {d.case.createdBy} on {d.case.createdAt.slice(0, 10)}</p>
      <p className={m.badges} data-testid="trade-summary">
        <Chip tone={d.run === null ? "plain" : open ? "amber" : "ok"} wrap>{d.run === null ? "Not cross-checked yet" : `${open} possible discrepanc${open === 1 ? "y" : "ies"} to examine of ${d.findings.length}`}</Chip>{" "}
        {d.paid ? <Chip tone={d.paid.state === "paid" ? "ok" : d.paid.state === "unpaid" ? "plain" : "amber"} wrap>{PAID_LABELS[d.paid.state]}</Chip> : null}
      </p>
      <p className={s.small}>Findings are possible discrepancies for a human document examiner. Clearline never declares a presentation compliant and does not move money.</p>
      <nav className={tr.toc} aria-label="Sections of this trade case">
        <a href="#terms">Terms</a><a href="#documents">Documents</a><a href="#findings">Findings</a><a href="#payments">Payments</a><a href="#timeline">Timeline</a>
      </nav>

      <section className={s.section} aria-labelledby="terms">
        <h2 className={s.h2} id="terms">Letter of credit terms</h2>
        <FlashMessage flashKey={`trade:mt700:${d.case.id}`} />
        {t && d.termsMeta ? (
          <div className={m.cols2}>
            <div className={m.part}>
              <p className={m.partName}>Version {d.termsMeta.version} of {d.termsMeta.versions} · {d.termsMeta.source === "mt700" ? "read from the MT700" : "entered by hand"} by {d.termsMeta.by}</p>
              <dl className={tr.fieldList} data-testid="trade-terms">
                <dt>Credit number</dt><dd>{t.lcNumber ?? "—"}</dd>
                <dt>Amount</dt><dd>{displayTradeAmount(BigInt(t.amountMinor), t.currency)}</dd>
                <dt>Tolerance</dt><dd>+{t.tolerancePlusPct}% / −{t.toleranceMinusPct}%</dd>
                <dt>Expiry</dt><dd>{t.expiryDate}{t.expiryPlace ? `, ${t.expiryPlace}` : ""}</dd>
                <dt>Latest shipment</dt><dd>{t.latestShipmentDate ?? "Not stated"}</dd>
                <dt>Presentation period</dt><dd>{t.presentationPeriodDays} calendar days after shipment, before expiry</dd>
                <dt>Port of loading</dt><dd>{t.portOfLoading ?? "Not stated"}</dd>
                <dt>Port of discharge</dt><dd>{t.portOfDischarge ?? "Not stated"}</dd>
                <dt>Goods</dt><dd>{t.goodsDescription ?? "Not stated"}</dd>
                <dt>Partial shipments</dt><dd>{yesNo(t.partialShipmentsAllowed)}</dd>
                <dt>Transhipment</dt><dd>{yesNo(t.transhipmentAllowed)}</dd>
                <dt>Insurance cover</dt><dd>At least {t.insuranceCoverPct}% of the invoice value</dd>
                <dt>Drafts at</dt><dd>{t.tenor ?? "Not stated"}</dd>
                <dt>Documents required</dt><dd>{t.requiredDocuments.length ? <ul className={s.plainList}>{t.requiredDocuments.map((r, i) => <li key={i}>{r.type ? DOCUMENT_LABELS[r.type] : "Not read by Clearline"}: {r.text}</li>)}</ul> : "None listed"}</dd>
              </dl>
              {(d.termsMeta.notes as string[]).length ? <details><summary className={`${s.small} ${tr.sum}`}>Notes from reading the terms ({(d.termsMeta.notes as string[]).length})</summary><ul className={s.small}>{(d.termsMeta.notes as string[]).map((n, i) => <li key={i}>{n}</li>)}</ul></details> : null}
            </div>
            <div className={m.part}>
              <p className={m.partName}>Parties</p>
              {d.parties.length === 0 ? <p>No parties recorded.</p> : (
                <dl className={tr.fieldList} data-testid="trade-parties">
                  {d.parties.map((p) => <Fragment key={p.id}><dt>{PARTY_ROLE_LABELS[p.role]}</dt><dd>{p.name}{p.country ? ` (${p.country})` : ""}{p.identifier && p.identifier !== p.name ? <> · <span className={tr.hash}>{p.identifier}</span></> : null}</dd></Fragment>)}
                </dl>
              )}
            </div>
          </div>
        ) : <Empty>No terms yet: import the credit&apos;s MT700 or enter its terms.</Empty>}
        {prepare ? (
          <>
            <h3 className={s.h3}>Import an MT700</h3>
            <Mt700Form caseId={d.case.id} />
            <details><summary className={tr.sum}>Enter the terms by hand (a new version)</summary><ManualTermsForm caseId={d.case.id} /></details>
            <details><summary className={tr.sum}>Record a party</summary><PartyForm caseId={d.case.id} /></details>
          </>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby="documents">
        <h2 className={s.h2} id="documents">Documents</h2>
        <p className={s.small}>Every version is kept. Each file&apos;s SHA-256 (algorithm id sha256-v1) is recorded when it is uploaded and checked again before a download.</p>
        <FlashMessage flashKey={`trade:doc:${d.case.id}`} />
        {versions.size === 0 ? <Empty>No documents uploaded yet.</Empty> : (
          <ul className={tr.docs}>
            {[...versions.entries()].map(([type, vs]) => {
              const [latest, ...older] = vs;
              return (
                <li key={type} className={tr.doc} data-testid={`trade-doc-${type}`}>
                  <p className={m.partName}>{latest.label}</p>
                  <DocVersion v={latest} />
                  {older.length ? <details><summary className={`${s.small} ${tr.sum}`}>Earlier versions ({older.length})</summary>{older.map((o) => <div key={o.id} className={tr.docOld}><DocVersion v={o} /></div>)}</details> : null}
                </li>
              );
            })}
          </ul>
        )}
        {prepare ? <><h3 className={s.h3}>Upload a document</h3><DocumentForm caseId={d.case.id} /></> : null}
      </section>

      <section className={s.section} aria-labelledby="findings">
        <h2 className={s.h2} id="findings">Possible discrepancies</h2>
        {d.run ? <p className={s.small} data-testid="trade-run">Last cross-check by {d.run.by} on {when(d.run.at)}{d.run.presentationDate ? `, documents presented on ${d.run.presentationDate}` : ", no presentation date"} · {d.run.findingCount} found · engine {d.run.engineVersion}</p> : <p>Not cross-checked yet.</p>}
        {d.run && d.findings.length === 0 ? <Empty>These checks found no possible discrepancy. This is not a statement that the presentation complies: a document examiner decides.</Empty> : null}
        {examine && uploadedSome ? <p className={s.small} role="note">You uploaded documents of this case, so another Approver examines its findings.</p> : null}
        {d.findings.map((f) => (
          <article key={f.id} className={tr.finding} aria-labelledby={`f-${f.id}`} data-testid={`finding-${f.code}`}>
            <h3 className={tr.findingHead} id={`f-${f.id}`}><span className={tr.findingCode}>#{f.seq} {f.code}</span> <Chip tone={SEVERITY[f.severity] ?? "plain"}>{f.severity}</Chip></h3>
            <p>{f.message}</p>
            <div className={tr.sides}>
              {[f.a, f.b].map((x, i) => (
                <div key={i} className={tr.side}>
                  <p className={tr.sideLabel}>{SOURCE(x.source)} · {x.label}</p>
                  <p className={tr.sideValue}>{x.value ?? "Not stated"}</p>
                </div>
              ))}
            </div>
            {f.decision ? (
              <p data-testid={`decision-${f.code}`}><Chip tone={f.decision.decision === "accept" ? "warn" : "ok"} wrap>{f.decision.decision === "accept" ? "Accepted as a discrepancy" : "Rejected: not a discrepancy"}</Chip> by {f.decision.by} on {when(f.decision.at)}: {f.decision.reason}</p>
            ) : examine && !uploadedSome ? <DecisionForm findingId={f.id} code={f.code} /> : <p className={s.small}>Awaiting the examiner (an Approver who uploaded none of the documents).</p>}
          </article>
        ))}
        {prepare ? <><h3 className={s.h3}>Run the cross-check</h3><CrossCheckForm caseId={d.case.id} today={today} /></> : null}
      </section>

      <section className={s.section} aria-labelledby="payments">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="payments">Payments</h2>
          {/* B265: the linked records listed below, with what each shows and whether it counts; Finance, an Approver or an Admin */}
          {d.payments.length > 0 && can(ctx.role, "merchant_export") ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/trade-payments/${encodeURIComponent(d.case.id)}`} download data-testid="export-trade-payments-csv">Export CSV</a> : null}
        </div>
        <p className={s.small}>Clearline does not move money. Linked records show what was received against the credit; a stablecoin transfer is counted through the reconciled payment it belongs to, never at an assumed rate.</p>
        {d.paid && t ? (
          <dl className={tr.fieldList} data-testid="trade-paid">
            <dt>Status</dt><dd>{PAID_LABELS[d.paid.state]}</dd>
            <dt>Credit amount</dt><dd>{displayTradeAmount(BigInt(t.amountMinor), t.currency)} (between {displayTradeAmount(d.paid.min, t.currency)} and {displayTradeAmount(d.paid.max, t.currency)} with the tolerance)</dd>
            <dt>Received (counted)</dt><dd>{displayTradeAmount(d.paid.counted, t.currency)}</dd>
            <dt>Still to receive</dt><dd>{displayTradeAmount(d.paid.outstanding, t.currency)}</dd>
          </dl>
        ) : <p>Enter the credit&apos;s terms to see the paid status.</p>}
        {d.payments.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <caption className={s.small}>Linked records</caption>
              <thead><tr><th scope="col">Record</th><th scope="col">Shows</th><th scope="col">Counted</th></tr></thead>
              <tbody>
                {d.payments.map((p) => (
                  <tr key={p.id}>
                    <th scope="row"><span className={tr.wrap}>{p.kind.replace("_", " ")}: {p.href ? <a href={p.href}>{p.ref}</a> : <span className={tr.hash}>{p.ref}</span>}</span><br /><span className={s.small}>{p.evidence}</span></th>
                    <td>{p.amount}</td>
                    <td>{p.counted ? "Yes" : <span className={s.small}>No. {p.reason}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p>No payment records linked yet.</p>}
        {prepare ? <details><summary className={tr.sum}>Link a payment record</summary><PaymentLinkForm caseId={d.case.id} /></details> : null}
      </section>

      <section className={s.section} aria-labelledby="timeline">
        <h2 className={s.h2} id="timeline">Timeline</h2>
        {d.timeline.length === 0 ? <p>Nothing recorded yet.</p> : (
          <ol className={s.timeline} data-testid="trade-timeline">
            {d.timeline.map((e, i) => <li key={i}><p className={s.small}><strong>{when(e.at)}</strong> · {e.who ?? "Clearline"}</p><p>{e.summary}</p></li>)}
          </ol>
        )}
      </section>
    </>
  );
}

function DocVersion({ v }: { v: Awaited<ReturnType<typeof tradeCaseDetail>>["documents"][number] }) {
  const specs = DOCUMENT_FIELDS[v.type] ?? [];
  const fields = Object.entries(v.fields as Record<string, string>);
  return (
    <div>
      <p className={s.small}>Version {v.version}{v.latest ? " (current)" : ""} · {v.fileName} · {v.byteSize.toLocaleString("en")} bytes · uploaded by {v.uploadedBy} on {when(v.uploadedAt)} · <a href={`/api/control/merchant/trade/documents/${v.id}`}>Download</a></p>
      <p className={tr.hashRow}><span className={s.small}>{v.hashAlgorithm}</span> <span className={tr.hash} data-testid="doc-hash">{v.sha256}</span> <CopyButton value={v.sha256} label={`Copy the SHA-256 of ${v.label} version ${v.version}`} /></p>
      {fields.length ? (
        <dl className={tr.fieldList}>
          {fields.map(([k, val]) => <Fragment key={k}><dt>{specs.find((x) => x.key === k)?.label ?? k}</dt><dd>{val}</dd></Fragment>)}
        </dl>
      ) : null}
    </div>
  );
}
