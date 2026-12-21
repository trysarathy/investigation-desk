import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { EVM_CHAIN_IDS } from "@/lib/clearline/chain-ingest/evm-source";
import { can } from "./authz";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M1 (mockup 03-transaction-detail, "Raw event"): the chain's own log of a payment's transfers, exactly as the node
 * returned it. Stored only for wallets the continuous reader follows, and only while the chain still has the block.
 * Read-only: row-level security, the member's entity scope, and the entity of the payment that asks.
 */
export interface ChainLog { network: string; txHash: string; logIndex: number; readAt: string; raw: unknown }

export async function chainLogs(ctx: TenantContext, entityId: string, transfers: readonly { network: string; txHash: string; logIndex: number }[]): Promise<ChainLog[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  if (!transfers.length || !inEntityScope(ctx, entityId)) return [];
  const ids: Readonly<Record<string, number>> = EVM_CHAIN_IDS;
  const E = t.chainEvents;
  const rows = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => openRows(tx, ctx.orgId, "chain_events", await tx.select().from(E)
    .where(and(eq(E.orgId, ctx.orgId), eq(E.entityId, entityId), isNull(E.rolledBackAt), inArray(E.txHash, [...new Set(transfers.map((x) => x.txHash.toLowerCase()))])))), { read: true });
  return transfers.flatMap((x) => {
    const r = rows.find((e) => e.chainId === ids[x.network] && e.txHash === x.txHash.toLowerCase() && e.logIndex === x.logIndex);
    return r ? [{ network: x.network, txHash: x.txHash, logIndex: x.logIndex, readAt: r.readAt.toISOString(), raw: r.raw }] : [];
  });
}
