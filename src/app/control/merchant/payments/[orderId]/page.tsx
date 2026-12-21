/* eslint-disable @next/next/no-html-link-for-pages -- plain links on purpose: every page is a full load rendered on the server from the database (as in rc5 Control) */
import { Fragment } from "react";
import type { Metadata } from "next";
import { can } from "@/server/authz";
import { orNotFound } from "@/server/control-page";
import { merchantPaymentDetail } from "@/server/merchant";
import { paymentContext, paymentJournal, receivingWallets, type StoredBank, type StoredDifference, type StoredExplanation, type StoredLedger, type StoredProviderRecord, type StoredTransfer } from "@/server/merchant-ui";
import { merchantMember } from "@/server/merchant-page";
import { entityToleranceMinor, invoiceAllocations } from "@/server/allocations";
import { MerchantWaterfall } from "@/components/merchant/waterfall";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { SubmitWriteoff } from "@/components/merchant/forms";
import { PaymentChainCheck, RecheckChain } from "@/components/merchant/chain-checks";
import { paymentChainCheck } from "@/server/chain-checks";
import { FlashMessage } from "@/components/control/forms";
import { EvidenceBadge, EvidenceRail, HashLink, Mono, StatusBadge } from "@/components/ui";
import { railFromMatch } from "@/lib/clearline/merchant/rail";
import { buildLineage } from "@/lib/clearline/merchant/lineage";
import { TxLineage } from "@/components/merchant/lineage";
import { xeroPostingEnabled } from "@/server/ledger-posting";
import { Chip, DecisionChip, STEP_NAMES, bankStatusLabel, differenceLabel, fiat, networkLabel, token, whenIn } from "@/components/merchant/ui";
import { NEEDS_A_RATE, differenceNeedsRate, fiatOrNeedsRate, unknownFiat } from "@/lib/clearline/merchant/fiat-value";

export const metadata: Metadata = { title: "Payment" };

const WO_STATUS: Record<string, string> = { proposed: "Proposed by the engine", awaiting_approval: "Awaiting a second person's approval", approved: "Approved by a second person", rejected: "Rejected", superseded: "Superseded by a later reconciliation" };
const KIND_LABEL: Record<string, string> = { chain: "Chain", provider: "Provider", settlement: "Settlement", bank: "Bank", reconciliation: "Clearline", exception: "Exception", note: "Note", evidence: "Evidence", approval: "Approval", decision: "Decision" };

/** The smallest set of differences whose amounts add up to `target` (minor units), or null. At most a dozen differences. */
function explainingSet(diffs: StoredDifference[], target: bigint): StoredDifference[] | null {
  const xs = diffs.slice(0, 12);
  let best: StoredDifference[] | null = null;
  for (let mask = 1; mask < 1 << xs.length; mask++) {
    const pick = xs.filter((_, i) => mask & (1 << i));
    if (pick.reduce((a, x) => a + BigInt(x.amountMinor), 0n) === target && (!best || pick.length < best.length)) best = pick;
  }
  return best;
}

export default async function MerchantPaymentPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { ctx, shell } = await merchantMember();
  const { orderId: raw } = await params;
  const orderId = decodeURIComponent(raw);
  const [d, c, alloc, check, jr, wallets] = await Promise.all([orNotFound(merchantPaymentDetail(ctx, orderId)), orNotFound(paymentContext(ctx, orderId)), orNotFound(invoiceAllocations(ctx, orderId)), paymentChainCheck(ctx, orderId), paymentJournal(ctx, orderId), receivingWallets(ctx)]);
  // feat/chain-live: "Checking chain…" while this payment's chain check runs; "Re-check chain" for live data
  const checking = check?.status === "queued" || check?.status === "running";
  const mayRecheck = can(ctx.role, "merchant_reconcile") && shell.dataMode === "live";
  const chain = d.parts.chain as { transfers: StoredTransfer[]; pending: { network: string; txHash: string; logIndex: number }[] };
  const provider = d.parts.provider as { records: StoredProviderRecord[]; note: string };
  const bank = d.parts.bank as StoredBank;
  const ledger = d.parts.ledger as StoredLedger;
  const ex = d.explanation as StoredExplanation;
  const cur = ledger.invoice.currency;
  const tolerance = ledger.invoice.amountMinor === null ? null : await entityToleranceMinor(ctx, c.entityId, BigInt(ledger.invoice.amountMinor));
  const mayPropose = can(ctx.role, "propose_writeoff");
  const fin = (r: (typeof c.chainRows)[number] | undefined) => (r ? (r.finalised ? "final" : "not final") : "—");
  const ent = shell.entities.find((e) => e.id === c.entityId) ?? null;
  const when = (v: string | Date | null | undefined) => whenIn(v, ent);
  // the differences of the current decision; rows an earlier run wrote and a later run superseded are kept, and shown
  // apart (v1 phase 0: marked superseded in the database, not filtered here)
  const current = ex.differences;
  const earlier = d.supersededDifferences as { id: string; type: string; amountMinor: string; currency: string; reason: string; ruleId: string; supersededAt: string | null }[];
  // a payment in parts: the parts, and the differences that make up what is still open (or over)
  const parts = chain.transfers.length > 1 ? [...chain.transfers].sort((a, b) => a.timestamp.localeCompare(b.timestamp)) : [];
  const gap = BigInt(ledger.openBalanceMinor) - BigInt(ledger.customerOverpaymentMinor);
  const gapSet = parts.length && gap !== 0n ? explainingSet(current.filter((x) => x.type !== "partial_payment_open"), -gap) : null;
  const networks = new Set(parts.map((x) => x.network));

  // v1: a token-priced invoice shows its token price (base units), never a fiat amount it does not have
  const price = ledger.invoice.price;
  // v1 (#173): without a recorded rate the fiat amounts are unknown: "needs a rate", never 0
  const unk = unknownFiat(ledger);
  const diffAmountText = (x: { type: string; amountMinor: string; currency: string }) => (differenceNeedsRate(x.type, ledger) ? NEEDS_A_RATE : fiat(x.amountMinor, x.currency));
  const diffAmount = (x: { type: string; amountMinor: string; currency: string }) => fiatOrNeedsRate(differenceNeedsRate(x.type, ledger), () => fiat(x.amountMinor, x.currency));
  // v4 M3b (03-transaction-detail-dark): the lineage from the first transfer (a payment in parts lists every part below)
  const first = chain.transfers[0];
  const firstRow = first ? c.chainRows.find((r) => r.txHash === first.txHash && r.logIndex === first.logIndex) : undefined;
  const lineage = buildLineage({
    orderId, decision: d.decision, ruleId: d.ruleId, pendingTransfers: chain.pending.length, postingEnabled: xeroPostingEnabled(),
    transfer: first ? { network: first.network, networkLabel: networkLabel(first.network), txHash: first.txHash, logIndex: first.logIndex, block: first.block, confirmations: first.confirmations,
      symbol: first.symbol, tokenContract: first.tokenContract, amountBaseUnits: first.amountBaseUnits, decimals: first.decimals, to: first.to,
      toLabel: wallets.find((w) => w.network === first.network && w.address.toLowerCase() === first.to.toLowerCase())?.label ?? null,
      finality: firstRow ? { state: firstRow.finalityState === "final" ? "final" : "pending", label: firstRow.finality } : null } : null,
    differences: ex.differences.map((x) => `${differenceLabel(x.type)} ${diffAmountText(x)}`),
    journal: jr.journal, sync: jr.sync,
  });
  const invoiceText = price ? `${price.baseUnits} base units of ${price.token.contract} on ${networkLabel(price.token.network)} (priced in a token)` : fiat(ledger.invoice.amountMinor, cur);
  return (
    <>
      <p className={s.small}><a href="/control/merchant/payments">← All payments</a></p>
      <h1 className={s.title}>{orderId}</h1>
      <p className={s.lede}>Invoice {invoiceText} · entity {c.entityId} · issued {when(c.issuedAt)} · {checking ? <Chip tone="info">Checking chain…</Chip> : <DecisionChip decision={d.decision} />}</p>

      <section className={s.section} aria-labelledby="lineage-h">
        <h2 className={s.h2} id="lineage-h">Lineage</h2>
        <TxLineage steps={lineage} />
      </section>

      <section className={s.section} aria-labelledby="rail-h" data-testid="payment-rail">
        <h2 className={s.h2} id="rail-h">The clear line</h2>
        <EvidenceRail nodes={railFromMatch({ transfers: chain.transfers.length, pendingTransfers: chain.pending.length, providerRecords: provider.records.length,
          bank: { status: bank.status, batchTied: bank.batchTied, hasBankLine: bank.bankLineLabels.length > 0, settled: bank.settled } })} />
      </section>

      <MerchantWaterfall ledger={ledger} differences={ex.differences} toleranceMinor={tolerance} unknownFiat={unknownFiat(ledger).invoice} testId="payment-waterfall" />

      <section className={s.section} aria-labelledby="five">
        <h2 className={s.h2} id="five">Five records, side by side</h2>
        <p className={s.small}>Each record says only what its own source says. They are never merged into one status.</p>
        <div className={m.five}>
          <article className={m.part} aria-labelledby="p-chain" data-testid="part-chain">
            <h3 className={m.partName} id="p-chain">Chain</h3>
            <div className={m.partBody}>
              <PaymentChainCheck orderId={orderId} entityId={c.entityId} initial={check} mayRun={can(ctx.role, "merchant_reconcile")} />
              {mayRecheck && !checking ? <RecheckChain orderId={orderId} /> : null}
              {chain.transfers.length === 0 ? <p>No transfer found for this order.</p> : chain.transfers.map((x) => {
                // ledger-grade: the chain's own fact first (a provider's claim of the same transfer is a separate row)
                const row = c.chainRows.find((r) => r.txHash === x.txHash && r.logIndex === x.logIndex && r.source === "chain_client") ?? c.chainRows.find((r) => r.txHash === x.txHash && r.logIndex === x.logIndex);
                return (
                  <dl className={m.kv} key={`${x.txHash}:${x.logIndex}`}>
                    <dt>Amount</dt><dd>{token(x.amountBaseUnits, x.decimals, x.symbol)}</dd>
                    <dt>Network</dt><dd>{networkLabel(x.network)}</dd>
                    <dt>Tx</dt><dd><HashLink value={x.txHash} network={x.network} /></dd>
                    <dt>Block</dt><dd>{x.block} · {x.confirmations} conf. · {fin(row)}</dd>
                    {row ? <>
                      <dt>Finality</dt>
                      <dd data-testid="chain-finality"><StatusBadge kind={row.finalityState === "final" ? "matched" : "awaiting_evidence"} label={row.finality} wrap /> <span className={s.muted}>{row.rule}</span></dd>
                      <dt>Verified</dt>
                      <dd data-testid="chain-verification">{row.verification}{row.sourceHosts.length ? <span className={s.muted}> · {row.sourceHosts.join(" and ")}</span> : null}</dd>
                    </> : null}
                    <dt>To</dt><dd><HashLink value={x.to} network={x.network} kind="address" /></dd>
                    <dt>Sender</dt><dd>{x.senderFacts.length ? x.senderFacts.join(", ").replace(/_/g, " ") : "no recorded facts"} (a fact, never a judgement)</dd>
                    <dt>When</dt><dd>{when(x.timestamp)}</dd>
                  </dl>
                );
              })}
              {chain.pending.length ? <p><StatusBadge kind="awaiting_evidence" label={`${chain.pending.length} pending (not final)`} /></p> : null}
              {chain.pending.map((x) => {
                // ledger-grade: a transfer that is not final yet is shown with its state; the payment stays open
                const row = c.chainRows.find((r) => r.txHash === x.txHash && r.logIndex === x.logIndex && r.source === "chain_client") ?? c.chainRows.find((r) => r.txHash === x.txHash && r.logIndex === x.logIndex);
                return (
                  <dl className={m.kv} key={`p:${x.txHash}:${x.logIndex}`} data-testid="chain-pending">
                    <dt>Tx</dt><dd><HashLink value={x.txHash} network={x.network} /></dd>
                    {row ? <>
                      <dt>Block</dt><dd>{row.block} · {row.confirmations} conf.</dd>
                      <dt>Finality</dt>
                      <dd data-testid="chain-finality"><StatusBadge kind={row.finalityState === "final" ? "matched" : "awaiting_evidence"} label={row.finality} wrap /> <span className={s.muted}>{row.rule}</span></dd>
                      <dt>Verified</dt><dd data-testid="chain-verification">{row.verification}</dd>
                    </> : null}
                  </dl>
                );
              })}
              <p className={s.muted}>{c.chainRows.some((r) => r.source === "chain_client")
                ? "Read from the chain. Only a final transfer can close a payment as chain-verified; a transfer that is not final yet is shown and the payment stays open."
                : "Recorded fixture (no live chain connection)."}</p>
            </div>
          </article>
          <article className={m.part} aria-labelledby="p-provider" data-testid="part-provider">
            <h3 className={m.partName} id="p-provider">Provider</h3>
            <div className={m.partBody}>
              {provider.records.length === 0 ? <p>No provider record.</p> : provider.records.map((r) => (
                <dl className={m.kv} key={r.providerPaymentId}>
                  <dt>Record</dt><dd><Mono>{r.providerPaymentId}</Mono> · <a href={`/control/merchant/allocations/${encodeURIComponent(r.providerPaymentId)}`}>Allocations</a></dd>
                  <dt>Claims</dt><dd>{r.statusClaim.replace(/_/g, " ")}{r.displayedStatus ? ` (shown as “${r.displayedStatus}”)` : ""}</dd>
                  <dt>Credited</dt><dd>{fiat(r.creditedMinor, cur)}</dd>
                  <dt>Rate</dt><dd>{r.executedRate}</dd>
                  {r.feeMinor ? <><dt>Fee</dt><dd>{fiat(r.feeMinor, cur)}</dd></> : null}
                  <dt>Batch</dt><dd>{r.batchId ? <a href={`/control/merchant/batches/${encodeURIComponent(r.batchId)}`}>{r.batchId}</a> : "none"}</dd>
                </dl>
              ))}
              <p className={s.muted}>Provider statuses are claims, not proof.</p>
            </div>
          </article>
          <article className={m.part} aria-labelledby="p-bank" data-testid="part-bank">
            <h3 className={m.partName} id="p-bank">Bank</h3>
            <div className={m.partBody}>
              <p className={m.badges}>{bank.settlementVerified ? <StatusBadge kind="matched" label="Settlement verified" wrap /> : <StatusBadge kind="awaiting_evidence" label="Settlement not verified" wrap />} <EvidenceBadge level={bank.evidence} label={bank.evidenceLabel} wrap /></p>
              <dl className={m.kv}>
                <dt>Status</dt><dd>{bankStatusLabel(bank.status)}</dd>
                <dt>Batch</dt><dd>{bank.batchIds.length ? bank.batchIds.map((b) => <a key={b} className={s.mono} href={`/control/merchant/batches/${encodeURIComponent(b)}`}>{b}</a>) : "none"}</dd>
                <dt>Tied</dt><dd>{bank.batchTied ? "Yes, to the cent" : "No"}</dd>
                <dt>Settled</dt><dd data-testid="bank-settled">{bank.settled ? "Yes: tied to the cent, with an imported statement a second person confirmed" : "No"}</dd>
                {c.bankLines.map((l) => <Fragment key={l.lineId}><dt>Line</dt><dd><span className={s.mono}>{l.lineId}</span> · {fiat(l.amountMinor, l.currency)} · {l.valueDate}{l.source === "csv_import" ? " · imported, not bank-authenticated" : ""}</dd></Fragment>)}
              </dl>
            </div>
          </article>
          <article className={m.part} aria-labelledby="p-ledger" data-testid="part-ledger">
            <h3 className={m.partName} id="p-ledger">Ledger</h3>
            <div className={m.partBody}>
              <dl className={m.kv}>
                <dt>Invoice</dt><dd>{invoiceText}</dd>
                {ledger.fiatValue ? <><dt>Fiat value</dt><dd data-testid="fiat-value">{ledger.fiatValue.status === "rated"
                  ? <>{fiat(ledger.fiatValue.amountMinor, cur)} at {ledger.fiatValue.rate} ({ledger.fiatValue.pair}, {ledger.fiatValue.source})</>
                  : <>Needs a recorded rate: {ledger.fiatValue.reason}</>}</dd></> : null}
                <dt>Credited</dt><dd>{fiat(ledger.creditedMinor, cur)}</dd>
                <dt>Open</dt><dd data-testid="ledger-open">{fiatOrNeedsRate(unk.open, () => fiat(ledger.openBalanceMinor, cur))}</dd>
                {unk.overpaid ? <><dt>Overpaid</dt><dd data-testid="ledger-overpaid">{NEEDS_A_RATE} (customer liability)</dd></> : ledger.customerOverpaymentMinor !== "0" ? <><dt>Overpaid</dt><dd>{fiat(ledger.customerOverpaymentMinor, cur)} (customer liability)</dd></> : null}
                <dt>Balance</dt><dd>{ledger.balanceLabel}</dd>
              </dl>
            </div>
          </article>
          <article className={m.part} aria-labelledby="p-expl" data-testid="part-explanation">
            <h3 className={m.partName} id="p-expl">Explanation</h3>
            <div className={m.partBody}>
              <p><DecisionChip decision={d.decision} /></p>
              <p data-testid="deciding-step">Decided at step {d.decidingStep} ({STEP_NAMES[d.decidingStep] ?? "?"}) by rule <span className={s.mono}>{d.ruleId}</span>.</p>
              <ol className={s.small}>{ex.history.map((h, i) => <li key={i}>Step {h.step} · {h.outcome}: {h.detail}</li>)}</ol>
              <p className={s.muted}>Engine {d.engineVersion}; input sha256 <HashLink value={d.inputSha256} head={8} tail={8} /></p>
            </div>
          </article>
        </div>
      </section>

      {parts.length ? (
        <section className={s.section} aria-labelledby="parts-h" data-testid="parts">
          <h2 className={s.h2} id="parts-h">Paid in {parts.length} parts{networks.size > 1 ? ` on ${networks.size} chains` : ""}</h2>
          <div className={s.panel}>
            <ol>{parts.map((x, i) => {
              const pr = provider.records.find((r) => (x.linkId && r.ref.linkId === x.linkId) || (x.quoteId && r.ref.quoteId === x.quoteId));
              return <li key={`${x.txHash}:${x.logIndex}`} data-testid="part">Part {i + 1}: {token(x.amountBaseUnits, x.decimals, x.symbol)} on {networkLabel(x.network)}, {when(x.timestamp)}{pr ? <>; Provider record <span className={s.mono}>{pr.providerPaymentId}</span> credits {fiat(pr.creditedMinor, cur)} at {pr.executedRate}{pr.batchId ? <> in batch <a href={`/control/merchant/batches/${encodeURIComponent(pr.batchId)}`}>{pr.batchId}</a></> : null}</> : null}.</li>;
            })}</ol>
            <p data-testid="parts-gap">{unk.invoice ? <>Together the parts credit {fiat(ledger.creditedMinor, cur)}; the invoice is priced in a token and its fiat value {NEEDS_A_RATE}, so no fiat gap is shown.</> : gap === 0n ? <>Together the parts settle the invoice of {fiat(ledger.invoice.amountMinor, cur)} exactly.</> : gapSet ? (
              <>Together they credit {fiat(ledger.creditedMinor, cur)} of the invoice&rsquo;s {fiat(ledger.invoice.amountMinor, cur)}. The {fiat(gap < 0n ? -gap : gap, cur)} {gap > 0n ? "still open" : "paid over"} is {gapSet.map((x, i) => <span key={x.id}>{i ? (i === gapSet.length - 1 ? " and " : ", ") : ""}{differenceLabel(x.type).toLowerCase()} of {fiat(BigInt(x.amountMinor) < 0n ? -BigInt(x.amountMinor) : BigInt(x.amountMinor), x.currency)} ({x.reason.replace(/\.$/, "")})</span>)}. {d.decision === "matched_with_difference" ? "It is inside this entity's tolerance band, so the payment is matched with a difference, not closed silently." : null}</>
            ) : <>Together they credit {fiat(ledger.creditedMinor, cur)} of the invoice&rsquo;s {fiat(ledger.invoice.amountMinor, cur)}; {fiat(gap < 0n ? -gap : gap, cur)} is {gap > 0n ? "still open" : "paid over"}. The differences below explain it.</>}</p>
          </div>
        </section>
      ) : null}

      {alloc.priced && alloc.state && (alloc.approved.length || alloc.pending.length) ? (
        <section className={s.section} aria-labelledby="alloc-h" data-testid="invoice-allocations">
          <h2 className={s.h2} id="alloc-h">Paid by allocated payments</h2>
          <dl className={m.kv}>
            <dt>Invoice amount</dt><dd>{alloc.state.amount}</dd>
            <dt>Paid (approved allocations)</dt><dd>{alloc.state.paid}</dd>
            <dt>Remaining</dt><dd>{alloc.state.remaining}</dd>
            <dt>Status</dt><dd>{alloc.state.status.replace(/_/g, " ")} (tolerance {alloc.state.tolerance})</dd>
          </dl>
          {alloc.state.difference ? <p data-testid="allocation-difference"><Chip tone="warn">{alloc.state.difference.type === "partial_remainder" ? "Partial remainder" : "Over-allocated"}</Chip> {alloc.state.difference.reason}</p> : null}
          <ul className={s.plainList}>{alloc.approved.map((a) => (
            <li key={a.id}>Payment <a href={`/control/merchant/allocations/${encodeURIComponent(a.paymentId)}`}><Mono>{a.paymentId}</Mono></a>: {a.amount} · rule <Mono>{a.ruleId}</Mono> · approved by a second person</li>
          ))}</ul>
          {alloc.pending.length ? <p className={s.small}>Not yet approved: {alloc.pending.map((a) => `${a.paymentId} (${a.amount}, ${a.status.replace(/_/g, " ")})`).join("; ")}.</p> : null}
        </section>
      ) : null}

      <section className={s.section} aria-labelledby="diffs">
        <h2 className={s.h2} id="diffs">Differences</h2>
        {current.length === 0 ? <p>No differences: the records agree.</p> : (
          <div className={s.tableWrap} role="region" aria-label="Differences table" tabIndex={0}>
            <table className={s.table}>
              <caption className={s.small}>The typed differences behind the current result, each with the rule that found it.</caption>
              <thead><tr><th scope="col">Type</th><th scope="col" className={s.num}>Amount</th><th scope="col">Reason</th><th scope="col">Rule</th></tr></thead>
              <tbody>{current.map((x) => (
                <tr key={x.id} data-testid="difference-row"><td><Chip tone="info">{differenceLabel(x.type)}</Chip></td><td className={s.num} data-testid="difference-amount">{diffAmount(x)}</td><td>{x.reason}</td><td className={s.mono}>{x.ruleId}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {earlier.length ? (
          <details className={s.small} data-testid="earlier-differences">
            <summary>{earlier.length === 1 ? "1 difference" : `${earlier.length} differences`} recorded by an earlier run and superseded by a later one (kept for the record; not part of the current result)</summary>
            <ul>{earlier.map((x) => <li key={x.id}>{differenceLabel(x.type)} {diffAmount(x)}: {x.reason} <span className={s.mono}>({x.ruleId})</span>{x.supersededAt ? <> · superseded {when(x.supersededAt)}</> : null}</li>)}</ul>
          </details>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby="attention">
        <h2 className={s.h2} id="attention">Exceptions and write-offs</h2>
        {d.exceptions.length === 0 && (d.writeoffs as unknown[]).length === 0 ? <p>Nothing needs a person for this payment.</p> : null}
        {d.exceptions.map((e) => (
          <div className={s.panel} key={e.id}>
            <p className={s.row}><a href={`/control/merchant/exceptions/${encodeURIComponent(e.id)}`}><strong>{e.id}</strong></a> <Chip tone={e.status === "resolved" ? "ok" : "warn"}>{e.status.replace("_", " ")}</Chip> <span className={s.small}>Owner: {e.ownerRole}</span></p>
            <p>{e.reason}</p><p className={s.small}><strong>Next step:</strong> {e.nextStep}</p>
          </div>
        ))}
        {(d.writeoffs as { id: string; amountMinor: string; currency: string; status: string }[]).map((w) => (
          <div className={s.panel} key={w.id}>
            <p className={s.row}><strong>Write-off {fiat(w.amountMinor, w.currency)}</strong> <Chip tone={w.status === "approved" ? "ok" : w.status === "rejected" ? "warn" : "amber"}>{WO_STATUS[w.status] ?? w.status}</Chip></p>
            <p className={s.small}>The engine proposes it; Finance submits it; a different Approver decides it on the <a href="/control/merchant/approvals">Approvals</a> page.</p>
            {w.status === "proposed" && mayPropose ? <SubmitWriteoff writeoffId={w.id} amount={fiat(w.amountMinor, w.currency)} /> : <FlashMessage flashKey={`writeoff:${w.id}`} />}
          </div>
        ))}
      </section>

      <section className={s.section} aria-labelledby="timeline">
        <h2 className={s.h2} id="timeline">Evidence timeline</h2>
        <ol className={s.timeline}>
          {c.timeline.map((x, i) => (
            <li key={i} className={x.independent ? s.timelineIndependent : undefined}>
              <p className={s.small}><strong>{when(x.at)}</strong> · {KIND_LABEL[x.kind]} · {x.independent ? <Chip tone="ok">Independent evidence</Chip> : <Chip>Not independent</Chip>}</p>
              <p><strong>{x.title}</strong></p>
              <p className={s.small}>{x.detail}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className={s.section} aria-labelledby="pack">
        <h2 className={s.h2} id="pack">Evidence pack</h2>
        <p className={s.small}>Chain proof, provider record, bank line, approvals and audit trail for this payment. Each download is recorded in the audit history. {d.label}.</p>
        {can(ctx.role, "merchant_export") ? (
          <ul className={m.downloads}>
            <li><a href={`/api/control/merchant/evidence?order=${encodeURIComponent(orderId)}&format=pdf`} download>Download PDF summary</a></li>
            <li><a href={`/api/control/merchant/evidence?order=${encodeURIComponent(orderId)}&format=csv`} download>Download CSV</a></li>
            <li><a href={`/api/control/merchant/evidence?order=${encodeURIComponent(orderId)}&format=json`} download>Download JSON</a></li>
            <li><a href={`/api/control/merchant/evidence?order=${encodeURIComponent(orderId)}&format=signed`} download data-testid="signed-pack">Download signed pack (ZIP)</a></li>
          </ul>
        ) : <p className={s.small} data-testid="export-not-allowed">Evidence packs are downloaded by Finance, an Approver or an Admin.</p>}
      </section>

      <section className={s.section} aria-labelledby="share-proof">
        <h2 className={s.h2} id="share-proof">Share a proof of this payment</h2>
        <p className={s.small}>A file that shows this one payment and its match, and proves Clearline recorded exactly it in a signed daily record. It reveals no other customer or payment. Anyone can check it on the <a href="/control/verify">Verify a pack</a> page, without an account. Each proof is recorded in the audit history.</p>
        {can(ctx.role, "merchant_export") ? (
          <p><a href={`/api/control/merchant/proof?order=${encodeURIComponent(orderId)}`} download data-testid="payment-proof">Download a shareable proof (JSON)</a></p>
        ) : <p className={s.small}>Proofs are created by Finance, an Approver or an Admin.</p>}
      </section>

      <section className={s.section} aria-labelledby="audit">
        <h2 className={s.h2} id="audit">Audit history</h2>
        {c.audit.length === 0 ? <p>No recorded actions yet.</p> : (
          <div className={s.tableWrap} role="region" aria-label="Audit history table" tabIndex={0}>
            <table className={s.table}>
              <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead>
              <tbody>{c.audit.map((a) => <tr key={a.seq}><td>{when(a.at)}</td><td>{a.actor}</td><td>{a.summary}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
