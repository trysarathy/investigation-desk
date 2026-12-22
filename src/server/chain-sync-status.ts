import "server-only";
import { and, eq } from "drizzle-orm";
import { topBarSync, type SyncRecord, type TopBarSync } from "@/lib/clearline/merchant/sync-view";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M1: how far each active wallet has been read by the continuous reader, for the Overview, Integrations and Wallets
 * screens. Only wallets the reader has tried or read; every other wallet is read when a reconciliation runs. Read-only,
 * row-level security plus the member's entity scope.
 */
export async function syncRecords(tx: Tx, ctx: TenantContext, entityId?: string): Promise<SyncRecord[]> {
  const W = t.entityWallets, S = t.chainStreams, T = t.chainStreamTries;
  const mine = and(eq(W.orgId, ctx.orgId), eq(W.status, "active"), ...(entityId ? [eq(W.entityId, entityId)] : []));
  const wallets = new Map((await tx.select({ id: W.id, network: W.network, entityId: W.entityId }).from(W).where(mine)).filter((w) => inEntityScope(ctx, w.entityId)).map((w) => [w.id, w]));
  if (!wallets.size) return [];
  const streams = new Map((await tx.select().from(S).where(eq(S.orgId, ctx.orgId))).map((s) => [s.walletId, s]));
  const tries = new Map((await tx.select().from(T).where(eq(T.orgId, ctx.orgId))).map((x) => [x.walletId, x]));
  return [...wallets.values()].filter((w) => streams.has(w.id) || tries.has(w.id)).map((w) => {
    const s = streams.get(w.id), x = tries.get(w.id);
    return {
      walletId: w.id, network: w.network,
      position: s ? { startBlock: s.startBlock, cursorBlock: s.cursorBlock, headBlock: s.headBlock } : null,
      tried: x ? { at: x.triedAt.getTime(), nextAt: x.nextTryAt.getTime(), error: x.error } : null,
    };
  });
}

/** v4 M3a: the top bar's one line (topBarSync), for every wallet the member may see. Read-only. */
export async function topBarSyncOf(ctx: TenantContext): Promise<TopBarSync | null> {
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => topBarSync(await syncRecords(tx, ctx), Date.now()), { read: true });
}
