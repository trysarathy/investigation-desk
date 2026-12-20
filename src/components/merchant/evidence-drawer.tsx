/**
 * D4 (v3 §9): the right evidence drawer, opened from a table row with `?evidence=<orderId>` (decision B53). Server
 * component: everything comes from the stored match record of that payment, entity-scoped by the same read the
 * payment page uses (merchantPaymentDetail). The clear line, where the money went, the on-chain record, the engine's
 * own match reasons and what to do next, with links to the full payment and exception pages, where every action
 * (and its four-eyes approval) stays. The safety alert joins the drawer once SA part 1 (#367) is merged.
 */
import type { TenantContext } from "@/server/tenant";
import { merchantPaymentDetail } from "@/server/merchant";
import { entityToleranceMinor } from "@/server/allocations";
import type { StoredBank, StoredExplanation, StoredLedger, StoredProviderRecord, StoredTransfer } from "@/server/merchant-ui";
import { EvidenceRail, HashPill } from "@/components/ui";
import { railFromMatch } from "@/lib/clearline/merchant/rail";
import { unknownFiat } from "@/lib/clearline/merchant/fiat-value";
import { closeDrawerHref, matchReasons, type Query } from "@/lib/clearline/merchant/evidence-drawer";
import { DecisionChip, fiat, networkLabel } from "./ui";
import { MerchantWaterfall } from "./waterfall";
import { DrawerFocus } from "./drawer-focus";
import d from "./evidence-drawer.module.css";

export async function EvidenceDrawer({ ctx, orderId, path, query }: { ctx: TenantContext; orderId: string; path: string; query: Query }) {
  const close = closeDrawerHref(path, query, orderId);
  const p = await merchantPaymentDetail(ctx, orderId).catch(() => null);
  const id = "evidence-drawer";
  if (!p) {
    return (
      <div id={id} className={d.drawer} role="dialog" aria-modal="false" aria-labelledby={`${id}-t`} tabIndex={-1} data-testid="evidence-drawer">
        <DrawerFocus targetId={id} closeHref={close} />
        <div className={d.head}><h2 className={d.title} id={`${id}-t`}>Payment {orderId}</h2><a className={d.close} href={close} aria-label="Close the evidence">×</a></div>
        <p>This payment is not available to you, or it has not been matched yet.</p>
      </div>
    );
  }
  const chain = p.parts.chain as { transfers: StoredTransfer[]; pending: { txHash: string }[] };
  const provider = p.parts.provider as { records: StoredProviderRecord[] };
  const bank = p.parts.bank as StoredBank;
  const ledger = p.parts.ledger as StoredLedger;
  const ex = p.explanation as StoredExplanation;
  const tx = chain.transfers[0] ?? null;
  const price = ledger.invoice.price;
  const tolerance = ledger.invoice.amountMinor === null ? null : await entityToleranceMinor(ctx, ledger.invoice.entityId, BigInt(ledger.invoice.amountMinor));
  const openEx = p.exceptions.find((e) => e.status !== "resolved") ?? null;
  const reasons = matchReasons(ex.history ?? []);
  const amount = price ? `${price.baseUnits} base units (priced in a token)` : fiat(ledger.invoice.amountMinor, ledger.invoice.currency);
  return (
    <div id={id} className={d.drawer} role="dialog" aria-modal="false" aria-labelledby={`${id}-t`} tabIndex={-1} data-testid="evidence-drawer">
      <DrawerFocus targetId={id} closeHref={close} />
      <div className={d.head}>
        <div>
          <p className={d.eyebrow}>Payment evidence</p>
          <h2 className={d.title} id={`${id}-t`}>{orderId} · {amount}</h2>
          <p className={d.small}><DecisionChip decision={p.decision} /></p>
        </div>
        <a className={d.close} href={close} aria-label="Close the evidence (Escape)">×</a>
      </div>
      <EvidenceRail nodes={railFromMatch({ transfers: chain.transfers.length, pendingTransfers: chain.pending.length, providerRecords: provider.records.length,
        bank: { status: bank.status, batchTied: bank.batchTied, hasBankLine: bank.bankLineLabels.length > 0, settled: bank.settled } })} />
      <MerchantWaterfall ledger={ledger} differences={ex.differences} toleranceMinor={tolerance} unknownFiat={unknownFiat(ledger).invoice} testId="drawer-waterfall" />
      <h3 className={d.h}>On-chain record</h3>
      {tx ? (
        <>
          <HashPill value={tx.txHash} network={tx.network} token={tx.symbol} expectedNetwork={price?.token.network ?? null} />
          <p className={d.small}>From {tx.from} to {tx.to} · {networkLabel(tx.network)} · {tx.confirmations} confirmations</p>
        </>
      ) : <p className={d.small}>{chain.pending.length ? "A transfer is seen but not final yet." : "No on-chain transfer is linked to this payment."}</p>}
      {reasons.length ? (
        <>
          <h3 className={d.h}>Why this match</h3>
          <ul className={d.reasons} data-testid="drawer-reasons">
            {reasons.map((r, i) => <li key={i}><span aria-hidden="true" className={`${d.sign} ${r.sign === "−" ? d.minus : ""}`}>{r.sign}</span><span><span className={d.vh}>{r.sign === "+" ? "Passed: " : r.sign === "−" ? "Failed: " : "Note: "}</span>{r.text}</span></li>)}
          </ul>
        </>
      ) : null}
      {ex.attention ? <p><strong>To resolve:</strong> {ex.attention.nextStep}</p> : null}
      <div className={d.actions}>
        {openEx ? <a className={`${d.btn} ${d.primary}`} href={`/control/merchant/exceptions/${encodeURIComponent(openEx.id)}`}>Open exception {openEx.id}</a> : null}
        <a className={`${d.btn} ${openEx ? "" : d.primary}`} href={`/control/merchant/payments/${encodeURIComponent(orderId)}`}>Open payment</a>
        <a className={d.btn} href={close}>Close</a>
      </div>
    </div>
  );
}
