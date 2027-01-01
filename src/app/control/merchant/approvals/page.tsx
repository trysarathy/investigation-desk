import { paymentName } from "@/lib/clearline/merchant/receipt";
import { approvalRequestLabel, approvalTitle } from "@/lib/clearline/merchant/approvals-view";
import type { Metadata } from "next";
import { can } from "@/server/authz";
import { APPROVALS_CLOSED_SHOWN, listMerchantApprovals } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { FlashMessage } from "@/components/control/forms";
import { SubmitWriteoff } from "@/components/merchant/forms";
import { Chip, Empty, differenceLabel, whenIn } from "@/components/merchant/ui";
import { ApprovalCard } from "@/components/merchant/approval-card";
import { ApprovalKeys } from "@/components/merchant/ApprovalKeys";
import { StaticTable } from "@/components/merchant/StaticTable";
import { CopyButton, Mono, StatusBadge } from "@/components/ui";
import { FiatAmount } from "@/components/merchant/FiatAmount";
import g from "@/components/merchant/screens-g2.module.css";
import { rateText, type RateToRecord } from "@/lib/clearline/merchant/daily-rate";
import { when } from "@/components/control/ui";

export const metadata: Metadata = { title: "Approvals" };

type WoPayload = { amountMinor: string; currency: string; orderId: string; differences: { id: string; type: string; amountMinor: string; reason: string }[]; matchDecision: string | null };
type AlPayload = { paymentId: string; currency: string; paymentAmountMinor: string; ruleId: string; explanation: string; allocations: { orderId: string; amountMinor: string }[] };
const titleOf = approvalTitle;
type RvPayload = { proposalId: string; reason: string; records: { kind: string; ref: string; externalId: string }[] };
type ResPayload = { exception: { id: string; orderId: string | null; reason: string; nextStep: string }; note: string; evidence: { id: string; body: string; reference: string | null }[]; match: { decision: string } | null };

const amt = (minor: string, currency: string) => <FiatAmount minor={minor} currency={currency} />;

export default async function ApprovalsPage() {
  const { ctx, shell } = await merchantMember();
  // a write-off is in its entity's currency: its time is shown in that entity's time zone when one entity has the currency
  const zoneOf = (currency: string | undefined) => { const es = shell.entities.filter((e) => e.currency === currency); return es.length === 1 ? es[0] : null; };
  const a = await listMerchantApprovals(ctx);
  const pending = a.requests.filter((r) => r.status === "pending");
  const closed = a.requests.filter((r) => r.status !== "pending");
  const mayDecide = can(ctx.role, "decide_approval");
  const mayPropose = can(ctx.role, "propose_writeoff");
  return (
    <>
      <h1 className={s.title}>Approvals</h1>
      <ApprovalKeys />
      <p className={s.lede}>Write-offs, payment allocations, exchange rates and resolutions wait here for a <strong>different</strong> person with the Approver role. The approver decides the exact version they reviewed: its SHA-256 goes with the decision, and the server and the database refuse any other version, or a decision by the person who prepared it.</p>
      {closed.slice(0, 20).map((r) => <FlashMessage key={r.id} flashKey={`decision:${r.id}`} />)}
      {pending.filter((r) => r.kind === "merchant_writeoff").map((r) => <FlashMessage key={r.id} flashKey={`writeoff:${r.subjectId}`} />)}

      <section className={s.section} aria-labelledby="pending">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="pending">Awaiting a decision ({pending.length})</h2>
          {/* B263: the waiting requests with the SHA-256 of each version; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && pending.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/approvals?view=waiting" download data-testid="export-approvals-waiting-csv">Export CSV</a> : null}
        </div>
        {pending.length === 0 ? <Empty>Nothing is waiting for approval.</Empty> : pending.map((r) => {
          const mine = r.requestedBy === ctx.userId;
          const what = r.kind === "merchant_writeoff" ? "write-off" : r.kind === "merchant_allocation" ? "allocation" : r.kind === "merchant_rate" ? "rate" : r.kind === "ledger_reversal" ? "reversal" : "resolution";
          return (
            <ApprovalCard key={r.id} requestId={r.id} labelledBy={`req-${r.id}`} decide={!mine && mayDecide ? { payloadSha256: r.payloadSha256, version: r.version, what } : null}>
              <h3 className={s.h3} id={`req-${r.id}`}>{titleOf(r)} · version {r.version}</h3>
              <p className={s.row}><StatusBadge kind="needs_review" label="Awaiting approval" /><span className={s.small}>Prepared by {r.requestedByName} · {r.kind === "merchant_writeoff" ? whenIn(r.createdAt, zoneOf((r.payload as WoPayload).currency)) : when(r.createdAt)}{r.orderId ? <> · payment <a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`}>{r.orderId}</a></> : null}</span></p>
              {r.kind === "merchant_writeoff" ? (() => {
                const p = r.payload as WoPayload;
                return (
                  <div>
                    <p>Write off <strong>{amt(p.amountMinor, p.currency)}</strong> on {p.orderId} (payment {p.matchDecision?.replace(/_/g, " ") ?? "—"}).</p>
                    <ul className={s.small}>{p.differences.map((d) => <li key={d.id}>{differenceLabel(d.type)} {amt(d.amountMinor, p.currency)}: {d.reason}</li>)}</ul>
                  </div>
                );
              })() : r.kind === "merchant_allocation" ? (() => {
                const p = r.payload as AlPayload;
                return (
                  <div data-testid="allocation-request">
                    <p>{paymentName(p.paymentId) === p.paymentId ? "Payment" : "Payment in"} <a href={`/control/merchant/allocations/${encodeURIComponent(p.paymentId)}`}>{paymentName(p.paymentId)}</a> ({amt(p.paymentAmountMinor, p.currency)}) allocated to {p.allocations.length} invoice{p.allocations.length === 1 ? "" : "s"} · rule <Mono>{p.ruleId}</Mono></p>
                    <ul className={s.small}>{p.allocations.map((x) => <li key={x.orderId}><a href={`/control/merchant/payments/${encodeURIComponent(x.orderId)}`}>{x.orderId}</a>: {amt(x.amountMinor, p.currency)}</li>)}</ul>
                    <p className={s.small}>{p.explanation}</p>
                  </div>
                );
              })() : r.kind === "merchant_rate" ? (() => {
                const p = r.payload as RateToRecord, e = shell.entities.find((y) => y.id === p.entityId);
                return (
                  <div data-testid="rate-request">
                    <p>Record <strong>{rateText(p.pair, p.rate)}</strong> for {e?.name ?? p.entityId}, from {whenIn(p.observedAt, e)}. Source: {p.source}.</p>
                    <p className={s.small}>It values payments received in the 24 hours after that time. Check it against the source: a recorded rate is not changed later.</p>
                  </div>
                );
              })() : r.kind === "ledger_reversal" ? (() => {
                const p = r.payload as RvPayload;
                return (
                  <div data-testid="reversal-request">
                    <p>Take journal <Mono>{p.proposalId}</Mono> back out of Xero: {p.records.map((x) => x.kind === "payment" ? `delete the payment of ${x.ref}` : "delete or void the manual journal").join(", ")}. Reason: {p.reason}</p>
                    <p className={s.small}>Approving sends this to Xero at once. A reversed journal is not posted again; a correction is a new journal.</p>
                  </div>
                );
              })() : (() => {
                const p = r.payload as ResPayload;
                return (
                  <div>
                    <p><strong>Exception:</strong> <a href={`/control/merchant/exceptions/${encodeURIComponent(p.exception.id)}`}>{p.exception.id}</a> — {p.exception.reason}</p>
                    <p><strong>Proposed resolution:</strong> {p.note}</p>
                    <p className={s.small}><strong>Evidence cited (attached by a person, not independent):</strong></p>
                    <ul className={s.small}>{p.evidence.map((x) => <li key={x.id}>{x.body}{x.reference ? ` [${x.reference}]` : ""}</li>)}</ul>
                  </div>
                );
              })()}
              <details>
                <summary>The exact payload under review</summary>
                <pre className={m.pre}>{JSON.stringify(r.payload, null, 2)}</pre>
              </details>
              {mine ? <p className={s.small} data-testid="preparer-note">You prepared this {what}, so you cannot approve it. A different approver must decide.</p>
                : mayDecide ? null
                : <><p className={`${s.small} ${g.sha}`}>SHA-256 <Mono>{r.payloadSha256}</Mono> <CopyButton value={r.payloadSha256} label={`Copy SHA-256 ${r.payloadSha256}`} /></p><p className={s.small}>Only a person with the Approver role can decide.</p></>}
            </ApprovalCard>
          );
        })}
      </section>

      <section className={s.section} aria-labelledby="to-submit">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="to-submit">Write-offs proposed by the engine, not yet submitted ({a.writeoffsToSubmit.length})</h2>
          {/* B264: exact amounts in each write-off's currency; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && a.writeoffsToSubmit.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/approvals?view=to_submit" download data-testid="export-writeoffs-to-submit-csv">Export CSV</a> : null}
        </div>
        {a.writeoffsToSubmit.length === 0 ? <p>None.</p> : (
          <ul className={s.plainList}>{a.writeoffsToSubmit.map((w) => (
            <li key={w.id} className={s.panel}>
              <p><a href={`/control/merchant/payments/${encodeURIComponent(w.orderId)}`}>{w.orderId}</a>: write-off of {w.amount} <span className={s.mono}>({w.id})</span></p>
              {mayPropose ? <SubmitWriteoff writeoffId={w.id} amount={w.amount} /> : <p className={s.small}>Finance submits write-offs for approval.</p>}
            </li>
          ))}</ul>
        )}
      </section>

      <section className={s.section} aria-labelledby="closed">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="closed">Decided and superseded</h2>
          {/* B146: every decided and superseded request listed here, entity scope applied; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && closed.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/approvals" download data-testid="export-approvals-csv">Export CSV</a> : null}
        </div>
        {/* B369: the history is cut to the newest 200; every request awaiting a decision is always listed above */}
        {a.closedCapped ? <p className={s.small} data-testid="approvals-closed-capped">Showing the newest {APPROVALS_CLOSED_SHOWN} decided and superseded requests.</p> : null}
        {closed.length === 0 ? <p>None yet.</p> : (
          <div role="region" aria-label="Decided and superseded requests table" tabIndex={0} className={g.region}>
            <StaticTable label="Decided and superseded requests" filterLabel="Filter decided requests" columnsKey={`clearline:approvals:columns:${ctx.orgId}:${ctx.userId}`}
              columns={[
                { id: "request", header: "Request", sortable: true, hideable: false, rowHeader: true },
                { id: "status", header: "Status", sortable: true },
                { id: "by", header: "Prepared by", sortable: true },
                // B324 (mockup 02: every column whole at 1440 px): a decision's reason and its approval statement wrap
                // between words inside a bounded Decision column, so the table fits the card with no column cut at its edge
                { id: "decision", header: "Decision", className: `${m.fitCell} ${m.wideCell}` },
                { id: "sha", header: "SHA-256" },
              ]}
              rows={closed.map((r) => ({
                key: r.id, testId: "approval-closed-row",
                sort: { request: approvalRequestLabel(r), status: r.status, by: r.requestedByName,
                  decision: r.decisions.map((d) => `${d.decision} ${d.by} ${d.reason}`).join(" "), sha: r.payloadSha256 },
                cells: {
                  request: <>{approvalRequestLabel(r)}</>,
                  status: r.status === "approved" ? <StatusBadge kind="approved" label={r.status} /> : r.status === "rejected" ? <StatusBadge kind="exception" label={r.status} /> : <Chip tone="plain">{r.status}</Chip>,
                  by: r.requestedByName,
                  decision: <>{r.decisions.map((d, i) => <span key={i}>{d.decision === "approve" ? "Approved" : "Rejected"} by {d.by}: {d.reason}</span>)}{r.decisions.length === 0 ? <span className={s.muted}>No decision (a newer version replaced it)</span> : null}
                    {r.statement ? <span className={s.small} data-testid="approval-statement"> · {r.statement.signed
                      ? <>Signed approval statement ({r.statement.valid === "valid" ? "signature valid" : `signature ${r.statement.valid?.replace(/_/g, " ")}`}, key <Mono>{r.statement.keyId}</Mono>)</>
                      : <>Approval statement recorded, UNSIGNED (no signing key configured)</>}{r.statement.secondFactorVerifiedAt ? <>; second factor verified {when(r.statement.secondFactorVerifiedAt)}</> : null}</span> : null}</>,
                  sha: <span className={g.sha}><Mono title={r.payloadSha256}>{r.payloadSha256.slice(0, 16)}…</Mono><CopyButton value={r.payloadSha256} label={`Copy SHA-256 ${r.payloadSha256}`} /></span>,
                },
              }))} />
          </div>
        )}
      </section>
    </>
  );
}
