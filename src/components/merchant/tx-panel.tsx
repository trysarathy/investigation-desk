/**
 * v4 M3b (03-transaction-detail-dark): the detail panel beside the Transactions list, opened with `?open=<order>`.
 * Server component; everything comes from the stored records of that payment, through the same entity-scoped reads as
 * the payment page. Read only: actions (write-off, resolution, their second-person approval) stay on the full pages.
 */
import { can } from "@/server/authz";
import { AccessDenied, type TenantContext } from "@/server/tenant";
import { chainLogs } from "@/server/chain-logs";
import { merchantPaymentDetail } from "@/server/merchant";
import { paymentContext, type StoredBank, type StoredExplanation, type StoredLedger, type StoredTransfer } from "@/server/merchant-ui";
import { HashLink, StatusBadge } from "@/components/ui";
import { NEEDS_A_RATE, differenceNeedsRate } from "@/lib/clearline/merchant/fiat-value";
import { BAND_RULE } from "@/lib/clearline/merchant/explain";
import { bandOf } from "@/lib/clearline/merchant/lineage";
import { matchReasonLine } from "@/lib/clearline/merchant/match-reason";
import { TX_TABS, matchSteps, panelActions, panelNamesPayer, titleTail, txCloseHref, txPanelHref, type Query, type TxTab } from "@/lib/clearline/merchant/tx-panel";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { ChainBadge, TokenBadge } from "./chain-token";
import { PaymentLineage } from "./payment-lineage";
import { TxPanelKeys } from "./tx-panel-keys";
import { Chip, DecisionChip, STEP_NAMES, bankStatusLabel, differenceLabel, fiat, token, whenIn } from "./ui";

const ID = "tx-panel";

export async function TxPanel({ ctx, orderId, tab, query, entities }: {
  ctx: TenantContext; orderId: string; tab: TxTab; query: Query; entities: { id: string; timezone: string; utcOffsetMinutes: number }[];
}) {
  const close = txCloseHref(query, orderId);
  const found = await Promise.all([merchantPaymentDetail(ctx, orderId), paymentContext(ctx, orderId)]).catch((e: unknown) => {
    if (e instanceof AccessDenied && e.status === 404) return null; // unknown, or another entity's: the same words
    throw e;
  });
  if (!found) {
    return (
      <aside id={ID} className={m.txPanel} aria-labelledby={`${ID}-t`} tabIndex={-1} data-testid="tx-panel">
        <TxPanelKeys targetId={ID} closeHref={close} />
        <div className={m.txPanelHead}><h2 className={m.txPanelTitle} id={`${ID}-t`}>Payment not found</h2><a className={m.txPanelIcon} href={close} aria-label="Close the detail panel">×</a></div>
        <p>This payment is not available to you, or it has not been reconciled yet.</p>
      </aside>
    );
  }
  const [d, c] = found;
  const chain = d.parts.chain as { transfers: StoredTransfer[]; pending: { network: string; txHash: string; logIndex: number }[] };
  const bank = d.parts.bank as StoredBank;
  const ledger = d.parts.ledger as StoredLedger;
  const ex = d.explanation as StoredExplanation;
  const ent = entities.find((e) => e.id === c.entityId) ?? null, offset = ent?.utcOffsetMinutes ?? 0;
  const when = (v: string | null) => whenIn(v, ent);
  const why = matchReasonLine({ decision: d.decision, differences: ex.differences.length, transfers: chain.transfers, records: (d.parts.provider as { records: { transferRef?: { network: string; txHash: string } }[] }).records, issuedAt: c.issuedAt, utcOffsetMinutes: offset });
  const tx = chain.transfers[0];
  const more = chain.transfers.length - 1;
  const logs = tab === "raw" ? await chainLogs(ctx, c.entityId, chain.transfers) : [];
  const full = `/control/merchant/payments/${encodeURIComponent(orderId)}`;
  const openEx = d.exceptions.find((e) => e.status !== "resolved");
  const diffs = ex.differences.map((x) => ({ ...x, text: `${differenceLabel(x.type)} ${differenceNeedsRate(x.type, ledger) ? NEEDS_A_RATE : fiat(x.amountMinor, x.currency)}` }));
  const invoice = ledger.invoice.price ? "priced in a token" : fiat(ledger.invoice.amountMinor, ledger.invoice.currency);
  return (
    <aside id={ID} className={m.txPanel} aria-labelledby={`${ID}-t`} tabIndex={-1} data-testid="tx-panel">
      <TxPanelKeys targetId={ID} closeHref={close} />
      <div className={m.txPanelHead}>
        <p className={m.txPanelEyebrow}>Transfer{tx ? <> · <ChainBadge network={tx.network} /> · <TokenBadge symbol={tx.symbol} /></> : null}</p>
        <span className={m.txPanelIcons}>
          <a className={m.txPanelIcon} href={full} aria-label="Open the full payment page" title="Open the full payment page">⤢</a>
          <a className={m.txPanelIcon} href={close} aria-label="Close the detail panel (Escape)" title="Close (Escape)">×</a>
        </span>
      </div>
      <h2 className={m.txPanelTitle} id={`${ID}-t`}>{tx ? <><span className={s.mono}>{token(tx.amountBaseUnits, tx.decimals, tx.symbol)}</span> {titleTail(c.customer, orderId, d.decision)}</> : <>{orderId}: no final transfer yet</>}</h2>
      <p className={m.txPanelChips}><DecisionChip decision={d.decision} />{diffs.slice(0, 2).map((x) => <Chip key={x.id} tone="warn">{x.text}</Chip>)}{panelNamesPayer(c.customer, d.decision) ? <Chip><span data-testid="tx-panel-invoice">{orderId}</span></Chip> : null}{more > 0 ? <Chip>+{more} more transfer{more === 1 ? "" : "s"}</Chip> : null}</p>
      <nav aria-label="Payment detail">
        <ul className={`${m.statusTabs} ${m.txPanelTabs}`}>
          {TX_TABS.map((t) => <li key={t.id}><a href={txPanelHref(query, orderId, t.id)} aria-current={t.id === tab ? "page" : undefined} data-testid={`tx-tab-${t.id}`}>{t.label}</a></li>)}
        </ul>
      </nav>
      <div data-testid={`tx-panel-${tab}`}>
        {tab === "lineage" ? <PaymentLineage ctx={ctx} orderId={orderId} d={d} c={c} utcOffsetMinutes={offset} /> : null}

        {tab === "details" ? (
          <>
            <dl className={m.kv}>
              <dt>Invoice</dt><dd>{orderId} · {invoice}</dd>
              <dt>Issued</dt><dd>{when(c.issuedAt)}</dd>
              <dt>Entity</dt><dd>{c.entityId}</dd>
              <dt>Ledger</dt><dd>{ledger.balanceLabel}</dd>
              <dt>Bank</dt><dd>{bankStatusLabel(bank.status)}</dd>
            </dl>
            {chain.transfers.map((x, i) => {
              const row = c.chainRows.find((r) => r.txHash === x.txHash && r.logIndex === x.logIndex);
              return (
                <section key={`${x.txHash}:${x.logIndex}`} aria-label={`Transfer ${i + 1}`}>
                  <h3 className={m.txPanelH}>Transfer{chain.transfers.length > 1 ? ` ${i + 1} of ${chain.transfers.length}` : ""}</h3>
                  <dl className={m.kv}>
                    <dt>Amount</dt><dd className={s.mono}>{token(x.amountBaseUnits, x.decimals, x.symbol)}</dd>
                    <dt>Chain</dt><dd><ChainBadge network={x.network} /></dd>
                    <dt>Tx hash</dt><dd><HashLink value={x.txHash} network={x.network} /></dd>
                    <dt>From</dt><dd><HashLink kind="address" value={x.from} network={x.network} /></dd>
                    <dt>To</dt><dd><HashLink kind="address" value={x.to} network={x.network} /></dd>
                    <dt>Contract</dt><dd><HashLink kind="address" value={x.tokenContract} network={x.network} /></dd>
                    <dt>Block</dt><dd><span className={s.mono}>{x.block.toLocaleString("en-US")}</span> · {x.confirmations.toLocaleString("en-US")} confirmations</dd>
                    {row ? <><dt>Finality</dt><dd><StatusBadge kind={row.finalityState === "final" ? "matched" : "awaiting_evidence"} label={row.finality} wrap /></dd></> : null}
                    <dt>Received</dt><dd>{when(x.timestamp)}</dd>
                  </dl>
                </section>
              );
            })}
            {chain.pending.length ? <p className={s.small}>{chain.pending.length} more transfer{chain.pending.length === 1 ? " is" : "s are"} seen on chain but not final yet.</p> : null}
          </>
        ) : null}

        {tab === "match" ? (
          <>
            <p data-testid="match-reason"><strong>{bandOf(d.decision)} confidence.</strong> {why ?? ex.attention?.reason ?? BAND_RULE[bandOf(d.decision)]}</p>
            <p>Decided at step {d.decidingStep} ({STEP_NAMES[d.decidingStep] ?? "?"}) by rule <span className={s.mono}>{d.ruleId}</span>.</p>
            <ul className={m.txSteps}>{matchSteps(ex.history ?? []).map((x, i) => <li key={i} data-sign={x.word}><span aria-hidden="true">{x.sign}</span><span><span className={m.srOnly}>{x.word}: </span>{x.text}</span></li>)}</ul>
            <h3 className={m.txPanelH}>Differences</h3>
            {diffs.length ? <ul className={s.plainList}>{diffs.map((x) => <li key={x.id}><strong>{x.text}</strong><br /><span className={s.small}>{x.reason}</span></li>)}</ul> : <p>No differences: the records agree.</p>}
            {ex.attention ? <p><strong>Suggested next step:</strong> {ex.attention.nextStep}</p> : null}
          </>
        ) : null}

        {tab === "activity" ? (
          <ol className={s.timeline}>{c.timeline.map((x, i) => (
            <li key={i}><p className={s.small}>{when(x.at)}</p><p><strong>{x.title}</strong></p><p className={s.small}>{x.detail}</p></li>
          ))}</ol>
        ) : null}

        {tab === "raw" ? (
          <>
            <h3 className={m.txPanelH}>Stored transfer record</h3>
            {chain.transfers.length ? <pre className={m.txRaw} tabIndex={0} aria-label="Stored transfer record, JSON">{JSON.stringify(chain.transfers, null, 2)}</pre> : <p>No final transfer is stored for this payment.</p>}
            <p className={s.small}>This is the record Clearline matched on, exactly as stored; amounts are integer base units.</p>
            <h3 className={m.txPanelH}>Chain event log</h3>
            {logs.map((l) => (
              <section key={`${l.txHash}:${l.logIndex}`} aria-label={`Chain event log ${l.logIndex}`} data-testid="chain-log">
                <pre className={m.txRaw} tabIndex={0} aria-label="Chain event log, JSON">{JSON.stringify(l.raw, null, 2)}</pre>
                <p className={s.small}>As the {l.network} node returned it, read {when(l.readAt)}. The amount is the hexadecimal number in <span className={s.mono}>data</span>.</p>
              </section>
            ))}
            {logs.length < chain.transfers.length ? <p className={s.small} data-testid="chain-log-none">{logs.length ? "Some of these transfers have no stored chain log." : "No chain log is available here for this payment."} Clearline keeps one for wallets it reads continuously; otherwise open the transaction in the explorer from Details.</p> : null}
          </>
        ) : null}
      </div>
      <p className={m.txPanelActions}>
        {panelActions({ orderId, openException: openEx ? { id: openEx.id, ownerUserId: openEx.ownerUserId ?? null } : null, mayInvestigate: can(ctx.role, "merchant_investigate") })
          .map((a) => <a key={a.testId} className={`${s.button} ${a.primary ? m.txPanelPrimary : s.buttonSecondary}`} href={a.href} data-testid={a.testId}>{a.label}</a>)}
      </p>
    </aside>
  );
}
