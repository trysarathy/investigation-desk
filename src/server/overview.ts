import "server-only";
import { and, eq } from "drizzle-orm";
import { receivedByChain } from "@/lib/clearline/merchant/overview";
import * as t from "./db/schema";
import { closeCockpitView, entityOnly } from "./merchant";
import { withTenant, type TenantContext } from "./tenant";

/**
 * v4 Overview: the Close cockpit's model for the entity and month (one source for matched %, exceptions by type and
 * completeness) plus the entity's stored on-chain transfer facts for "Received by chain". Read-only; the entity is
 * checked against the member's scope by entityOnly, and RLS keeps every row inside the organisation.
 */
export async function overviewView(ctx: TenantContext, entityId: string, month: string) {
  const cockpit = await closeCockpitView(ctx, entityId, month);
  const facts = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const ent = await entityOnly(tx, ctx, entityId);
    const rows = await tx.select({ network: t.chainTransfers.network, txHash: t.chainTransfers.txHash, logIndex: t.chainTransfers.logIndex, amountBaseUnits: t.chainTransfers.amountBaseUnits,
      decimals: t.chainTransfers.decimals, blockTime: t.chainTransfers.blockTime, source: t.chainTransfers.source })
      .from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, ctx.orgId), eq(t.chainTransfers.entityId, entityId)));
    return { offset: ent.utcOffsetMinutes, rows: rows.map((r) => ({ ...r, amountBaseUnits: String(r.amountBaseUnits), blockTime: r.blockTime.toISOString() })) };
  }, { read: true });
  return { cockpit, received: receivedByChain(facts.rows, month, facts.offset) };
}
