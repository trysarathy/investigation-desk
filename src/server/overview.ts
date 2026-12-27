import "server-only";
import { and, eq } from "drizzle-orm";
import { isSampleCompanyMode } from "@/lib/clearline/data-mode";
import { connectorRows, receivedByChain } from "@/lib/clearline/merchant/overview";
import { networkSync } from "@/lib/clearline/merchant/sync-view";
import { syncRecords } from "./chain-sync-status";
import { sourceFreshness } from "./merchant-ui";
import * as t from "./db/schema";
import { dataModeOf } from "./mapping-templates";
import { networkConfigOf } from "./network-config";
import { isEvm } from "@/lib/clearline/merchant/poisoning";
import { closeCockpitView, entityOnly } from "./merchant";
import { withTenant, type TenantContext } from "./tenant";

/**
 * v4 Overview: the Close cockpit's model for the entity and month (one source for matched %, exceptions by type and
 * completeness) plus the entity's stored on-chain transfer facts for "Received by chain". Read-only; the entity is
 * checked against the member's scope by entityOnly, and RLS keeps every row inside the organisation.
 */
export async function overviewView(ctx: TenantContext, entityId: string, month: string) {
  const [cockpit, fresh] = await Promise.all([closeCockpitView(ctx, entityId, month), sourceFreshness(ctx)]);
  const facts = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const ent = await entityOnly(tx, ctx, entityId);
    const rows = await tx.select({ network: t.chainTransfers.network, txHash: t.chainTransfers.txHash, logIndex: t.chainTransfers.logIndex, amountBaseUnits: t.chainTransfers.amountBaseUnits,
      decimals: t.chainTransfers.decimals, blockTime: t.chainTransfers.blockTime, source: t.chainTransfers.source, block: t.chainTransfers.block,
      fetchedAt: t.chainTransfers.fetchedAt, observedAt: t.chainTransfers.observedAt, toPlain: t.chainTransfers.toAddress })
      .from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.entityId, entityId)));
    const wallets = await tx.select({ network: t.entityWallets.network }).from(t.entityWallets)
      .where(and(eq(t.entityWallets.orgId, ctx.orgId), eq(t.entityWallets.entityId, entityId), eq(t.entityWallets.status, "active")));
    // B245: only the kind and times of the stored custodian and exchange movements; row-level security keeps an Auditor's empty (drizzle/0147)
    const O = t.offchainTransfers;
    const offchain = (await tx.select({ kind: O.kind, occurredAt: O.occurredAt, importedAt: O.importedAt }).from(O)
      .where(and(eq(O.orgId, ctx.orgId), eq(O.entityId, entityId)))).map((r) => ({ kind: r.kind, occurredAt: r.occurredAt.toISOString(), importedAt: r.importedAt.toISOString() }));
    const depth = Object.fromEntries((await networkConfigOf(tx, ctx.orgId)).map((n) => [n.network, n.confirmationsRequired]));
    return { offchain, fictional: isSampleCompanyMode((await dataModeOf(tx, ctx.orgId)).dataMode), offset: ent.utcOffsetMinutes, wallets: wallets.map((w) => w.network), depth, sync: networkSync(await syncRecords(tx, ctx, entityId), Date.now()),
      // B203: the receiving address, only to count distinct deposit addresses (the plaintext copy is kept until the
      // documented contract step of 0084; EVM addresses compare case-blind, as on the Wallets screen)
      rows: rows.map(({ toPlain, ...r }) => ({ ...r, to: isEvm(r.network) ? toPlain.toLowerCase() : toPlain, amountBaseUnits: String(r.amountBaseUnits), blockTime: r.blockTime.toISOString(), readAt: (r.fetchedAt ?? r.observedAt)?.toISOString() ?? null })) };
  }, { read: true });
  return {
    cockpit,
    received: receivedByChain(facts.rows, month, facts.offset),
    connectors: connectorRows({ facts: facts.rows, walletNetworks: facts.wallets, depth: facts.depth, month, utcOffsetMinutes: facts.offset, provider: fresh.provider, bank: fresh.bank, sync: facts.sync, fictional: facts.fictional, offchain: facts.offchain }),
  };
}
