import type { TenantContext } from "@/server/tenant";
import type { merchantPaymentDetail } from "@/server/merchant";
import { issuerContractKeys, paymentJournal, receivingWallets, type StoredExplanation, type StoredLedger, type StoredTransfer, type paymentContext } from "@/server/merchant-ui";
import { xeroPostingEnabled } from "@/server/ledger-posting";
import { buildLineage } from "@/lib/clearline/merchant/lineage";
import { tokenKey } from "@/lib/clearline/merchant/config";
import { matchReasonLine } from "@/lib/clearline/merchant/match-reason";
import { NEEDS_A_RATE, differenceNeedsRate } from "@/lib/clearline/merchant/fiat-value";
import { TxLineage, TxRawEvent } from "./lineage";
import { explorerName, explorerUrl } from "@/components/ui/logic";
import { SAMPLE_CHAIN_HOST } from "@/lib/clearline/sample/chain-label";

/** B229: the transaction's explorer page and the explorer's name, only for a network that has both. */
function explorerLink(network: string, txHash: string): { href: string; label: string } | null {
  const href = explorerUrl(network, "tx", txHash), label = explorerName(network);
  return href && label ? { href, label } : null;
}
import { differenceLabel, fiat, networkLabel } from "./ui";

/** v4 M3b: the lineage of one payment, from its stored records; shared by the payment page and the Transactions panel. */
export async function PaymentLineage({ ctx, orderId, d, c, utcOffsetMinutes }: {
  ctx: TenantContext; orderId: string; utcOffsetMinutes: number; d: Awaited<ReturnType<typeof merchantPaymentDetail>>; c: Awaited<ReturnType<typeof paymentContext>>;
}) {
  const [jr, wallets, issuers] = await Promise.all([paymentJournal(ctx, orderId), receivingWallets(ctx), issuerContractKeys(ctx)]);
  const chain = d.parts.chain as { transfers: StoredTransfer[]; pending: unknown[] };
  const ledger = d.parts.ledger as StoredLedger;
  const ex = d.explanation as StoredExplanation;
  const provider = d.parts.provider as { records: { transferRef?: { network: string; txHash: string } }[] };
  // from the first transfer; a payment in parts lists every part elsewhere
  const first = chain.transfers[0];
  const row = first ? c.chainRows.find((r) => r.txHash === first.txHash && r.logIndex === first.logIndex) : undefined;
  return <><TxLineage steps={buildLineage({
    orderId, decision: d.decision, ruleId: d.ruleId, pendingTransfers: chain.pending.length, postingEnabled: xeroPostingEnabled(),
    transfer: first ? { network: first.network, networkLabel: networkLabel(first.network), txHash: first.txHash, logIndex: first.logIndex, block: first.block, confirmations: first.confirmations,
      symbol: first.symbol, tokenContract: first.tokenContract, amountBaseUnits: first.amountBaseUnits, decimals: first.decimals, to: first.to,
      toLabel: wallets.find((w) => w.network === first.network && w.address.toLowerCase() === first.to.toLowerCase())?.label ?? null,
      issuerContract: issuers.has(tokenKey(first.network, first.tokenContract)),
      // B229: a fact from the sample chain source is fictional, so no explorer could find it: never linked
      explorer: row?.sourceHosts.includes(SAMPLE_CHAIN_HOST) ? null : explorerLink(first.network, first.txHash),
      finality: row ? { state: row.finalityState === "final" ? "final" : "pending", label: row.finality } : null } : null,
    differences: ex.differences.map((x) => `${differenceLabel(x.type)} ${differenceNeedsRate(x.type, ledger) ? NEEDS_A_RATE : fiat(x.amountMinor, x.currency)}`),
    reason: matchReasonLine({ decision: d.decision, differences: ex.differences.length, transfers: chain.transfers, records: provider.records, issuedAt: c.issuedAt, utcOffsetMinutes }),
    heldBecause: ex.attention?.reason ?? null,
    customer: c.customer, journal: jr.journal, sync: jr.sync,
  })} />{first ? <TxRawEvent transfer={first} /> : null}</>;
}
