import type { Metadata } from "next";
import { orNotFound } from "@/server/control-page";
import { paymentAllocations } from "@/server/allocations";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { FlashMessage } from "@/components/control/forms";
import { HashLink, Mono } from "@/components/ui";
import { Chip } from "@/components/merchant/ui";
import { ChainBadge } from "@/components/merchant/chain-token";
import { paymentName } from "@/lib/clearline/merchant/receipt";
import { spreadPayment } from "@/lib/clearline/merchant/workbench";
import { AllocationEditor, SubmitAllocation } from "@/components/merchant/allocation-editor";

export const metadata: Metadata = { title: "Payment allocations" };

const STATUS: Record<string, string> = { draft: "Draft (not submitted)", awaiting_approval: "Awaiting a second person's approval" };
/** Minor units → the decimal the editor shows ("125050" SGD → "1250.50"). */
const decimal = (minor: string, dp = 2) => { const p = minor.padStart(dp + 1, "0"); return `${p.slice(0, -dp)}.${p.slice(-dp)}`; };

/** A receipt with no rate yet has no value to lay over the invoices: each starts at its open amount, and the server checks the total. */
const NO_LIMIT = 10n ** 18n;

/** feat/split-payments: the payment page. Which invoices one provider payment covers, and a simple editor. */
export default async function PaymentAllocationsPage({ params, searchParams }: { params: Promise<{ paymentId: string }>; searchParams: Promise<{ invoice?: string | string[] }> }) {
  const { ctx } = await merchantMember();
  const paymentId = decodeURIComponent((await params).paymentId);
    // v4 M3b: the Reconciliation workbench hands over the invoices a person picked (?invoice=…); they only fill the editor,
  // and never replace a draft, a pending or an approved allocation. Unknown or fully paid invoices are ignored.
  const wanted = [(await searchParams).invoice ?? []].flat().slice(0, 50);
  const a = await orNotFound(paymentAllocations(ctx, paymentId, wanted));
  const p = a.payment, r = a.receipt, name = paymentName(paymentId);
  const picked = a.open.length || a.approved.length ? [] : spreadPayment(r && !r.rate ? NO_LIMIT : BigInt(p.amountMinor), wanted.flatMap((id) => a.invoices.filter((i) => i.orderId === id && BigInt(i.openMinor) > 0n).map((i) => ({ orderId: i.orderId, openMinor: BigInt(i.openMinor) }))));
  const editFrom = picked.length ? picked.map((x) => ({ orderId: x.orderId, amount: decimal(x.amountMinor.toString()) }))
    : a.open.length ? a.open.map((x) => ({ orderId: x.orderId, amount: decimal(x.amountMinor) }))
    : a.approved.length ? a.approved.map((x) => ({ orderId: x.orderId, amount: decimal(x.amountMinor) }))
    : a.suggestion ? a.suggestion.allocations.map((x) => ({ orderId: x.orderId, amount: decimal(x.amountMinor) })) : [];
  const editRule = picked.length ? "M4.split.manual" as const : !a.open.length && !a.approved.length && a.suggestion ? "M4.split.sum" as const : (a.open[0]?.ruleId ?? "M4.split.manual") as "M4.split.sum" | "M4.split.manual";
  return (
    <>
      {r ? (
        <>
          <p className={s.small}><a href="/control/merchant/reconciliation">← Reconciliation workbench</a></p>
          <h1 className={s.title}>Payment of {r.amount}</h1>
          <p className={s.lede}>This reached your own wallet and no provider record claims it, so you say which invoice it paid. Nothing is matched until a different person with the Approver role approves it, with a reason.</p>
          <section className={s.section} aria-label="The payment">
          <dl className={m.kv} data-testid="receipt-facts">
            <dt>Chain</dt><dd><ChainBadge network={r.network} /></dd>
            <dt>Transaction</dt><dd><HashLink value={r.txHash} network={r.network} /></dd>
            <dt>Received</dt><dd>{r.at.slice(0, 16).replace("T", " ")} UTC</dd>
            <dt>Value</dt><dd>{r.rate ? <>{p.amount} <span className={s.small}>at {r.rate.rate} {r.rate.currency} per {r.symbol} · {r.rate.stated ? "stated by the person who prepared this" : "recorded rate"}, {r.rate.source}</span></> : <><Chip tone="amber">Needs a rate</Chip> <span className={s.small}>{r.rateNote ?? "No rate is recorded for this payment."}</span></>}</dd>
          </dl>
          </section>
          {r.blocked ? <p role="status" data-testid="receipt-blocked"><Chip tone="amber">Cannot be matched now</Chip> {r.blocked}</p> : null}
        </>
      ) : (
        <>
          <p className={s.small}><a href={`/control/merchant/payments/${encodeURIComponent(p.anchorOrderId ?? "")}`}>← Payment for {p.anchorOrderId}</a></p>
          <h1 className={s.title}>Payment <Mono>{p.paymentId}</Mono></h1>
          <p className={s.lede}>{p.amount} credited by the provider (claims {p.statusClaim.replace(/_/g, " ")}). One payment can pay several invoices. Nothing is allocated until a different person with the Approver role approves it, with a reason.</p>
        </>
      )}
      <FlashMessage flashKey={`allocation:${paymentId}`} />
      <FlashMessage flashKey={`allocation-submit:${paymentId}`} />

      <section className={s.section} aria-labelledby="covered">
        <h2 className={s.h2} id="covered">Invoices covered (approved)</h2>
        {can(ctx.role, "merchant_export") && a.approved.length > 0 ? <p><a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href={`/api/control/merchant/exports/payment-allocations?payment=${encodeURIComponent(paymentId)}`} download data-testid="export-payment-allocations-csv">Export CSV</a></p> : null}
        {a.approved.length === 0 ? <p>No approved allocation yet.</p> : (
          <div className={s.tableWrap} role="region" aria-label="Invoices covered table, scrolls sideways" tabIndex={0}>
          <table className={s.table} data-testid="covered-invoices">
            <thead><tr><th scope="col" className={m.nowrap}>Invoice</th><th scope="col" className={s.num}>Amount</th><th scope="col">Rule</th><th scope="col" className={m.reasonCol}>Approval reason</th></tr></thead>
            <tbody>{a.approved.map((x) => (
              <tr key={x.id}><th scope="row" className={m.nowrap}><a href={`/control/merchant/payments/${encodeURIComponent(x.orderId)}`}>{x.orderId}</a></th><td className={s.num}>{x.amount}</td><td className={m.nowrap}><Mono>{x.ruleId}</Mono></td><td className={m.reasonCol}>{x.decisionReason}</td></tr>
            ))}</tbody>
          </table>
          </div>
        )}
        {a.explanation ? <p data-testid="allocation-explanation">{a.explanation}</p> : null}
        {r && !r.rate ? null : <dl className={m.kv}>
          <dt>Allocated</dt><dd>{a.remainder.allocated} of {p.amount}</dd>
          <dt>Not allocated</dt><dd>{a.remainder.remaining} (tolerance {a.remainder.tolerance})</dd>
        </dl>}
        {a.remainder.difference ? <p data-testid="payment-difference"><Chip tone="warn">{a.remainder.difference.type === "partial_remainder" ? "Partial remainder" : "Over-allocated"}</Chip> {a.remainder.difference.reason}</p> : null}
      </section>

      {a.suggestion ? (
        <section className={s.section} aria-labelledby="suggest" data-testid="split-suggestion">
          <h2 className={s.h2} id="suggest">Suggested split <Chip tone="info">needs review</Chip></h2>
          <p>{a.suggestion.explanation}</p>
          <p className={s.small}>{a.suggestion.candidatesSearched} open invoice(s) searched (at most 10). The editor below starts from this suggestion; saving it does not allocate anything.</p>
        </section>
      ) : a.suggestionNote ? <p className={s.small} data-testid="split-note">Split search: {a.suggestionNote}</p> : null}

      {a.open.length ? (
        <section className={s.section} aria-labelledby="open">
          <h2 className={s.h2} id="open">Proposed, not yet approved</h2>
          <ul className={s.plainList}>{a.open.map((x) => <li key={x.id}>{x.orderId}: {x.amount} · {STATUS[x.status] ?? x.status} · rule <Mono>{x.ruleId}</Mono></li>)}</ul>
          {a.pendingRequest ? <p className={s.small}>Version {a.pendingRequest.version} is in <a href="/control/merchant/approvals">Approvals</a>{a.pendingRequest.mine ? "; you prepared it, so a different approver must decide." : "."}</p>
            : a.canEdit ? <SubmitAllocation paymentId={paymentId} name={name} /> : null}
        </section>
      ) : null}

      {a.canEdit && r?.blocked ? null : a.canEdit ? (
        <section className={s.section} aria-labelledby="edit">
          <h2 className={s.h2} id="edit">Edit allocation</h2>
          <p className={s.small}>Add, remove or change invoices and amounts, then save a draft. Saving replaces any earlier draft (and withdraws it from approval). Over-allocation beyond tolerance is refused.</p>
          {picked.length ? <p className={s.small} data-testid="picked-note">Filled in from the Reconciliation workbench. Check the amounts, then save the draft.</p> : null}
          <AllocationEditor paymentId={paymentId} currency={p.currency} initial={editFrom} initialRule={editRule} invoices={a.invoices.map((i) => ({ orderId: i.orderId, open: i.open }))} name={name}
            rate={r ? { symbol: r.symbol, currencies: r.currencies.length ? r.currencies : [p.currency], currency: p.currency, rate: r.rate?.rate ?? "", source: r.rate?.source ?? "", stated: r.rate?.stated ?? false } : undefined} />
        </section>
      ) : <p className={s.small}>Payment Operations or Finance can propose an allocation.</p>}
    </>
  );
}
