import type { TenantContext } from "@/server/tenant";
import type { merchantPaymentDetail } from "@/server/merchant";
import { paymentJournal, receivingWallets, type StoredExplanation, type StoredLedger, type StoredTransfer, type paymentContext } from "@/server/merchant-ui";
import { xeroPostingEnabled } from "@/server/ledger-posting";
import { buildLineage } from "@/lib/clearline/merchant/lineage";
import { NEEDS_A_RATE, differenceNeedsRate } from "@/lib/clearline/merchant/fiat-value";
import { TxLineage } from "./lineage";
import { differenceLabel, fiat, networkLabel } from "./ui";

/** v4 M3b: the lineage of one payment, from its stored records; shared by the payment page and the Transactions panel. */
export async function PaymentLineage({ ctx, orderId, d, c }: {
  ctx: TenantContext; orderId: string; d: Awaited<ReturnType<typeof merchantPaymentDetail>>; c: Awaited<ReturnType<typeof paymentContext>>;
}) {
  const [jr, wallets] = await Promise.all([paymentJournal(ctx, orderId), receivingWallets(ctx)]);
  const chain = d.parts.chain as { transfers: StoredTransfer[]; pending: unknown[] };
  const ledger = d.parts.ledger as StoredLedger;
  const ex = d.explanation as StoredExplanation;
  // from the first transfer; a payment in parts lists every part elsewhere
  const first = chain.transfers[0];
  const row = first ? c.chainRows.find((r) => r.txHash === first.txHash && r.logIndex === first.logIndex) : undefined;
  return <TxLineage steps={buildLineage({
    orderId, decision: d.decision, ruleId: d.ruleId, pendingTransfers: chain.pending.length, postingEnabled: xeroPostingEnabled(),
    transfer: first ? { network: first.network, networkLabel: networkLabel(first.network), txHash: first.txHash, logIndex: first.logIndex, block: first.block, confirmations: first.confirmations,
      symbol: first.symbol, tokenContract: first.tokenContract, amountBaseUnits: first.amountBaseUnits, decimals: first.decimals, to: first.to,
      toLabel: wallets.find((w) => w.network === first.network && w.address.toLowerCase() === first.to.toLowerCase())?.label ?? null,
      finality: row ? { state: row.finalityState === "final" ? "final" : "pending", label: row.finality } : null } : null,
    differences: ex.differences.map((x) => `${differenceLabel(x.type)} ${differenceNeedsRate(x.type, ledger) ? NEEDS_A_RATE : fiat(x.amountMinor, x.currency)}`),
    journal: jr.journal, sync: jr.sync,
  })} />;
}
