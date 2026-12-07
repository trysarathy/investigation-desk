import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import * as t from "./db/schema";
import type { Tx } from "./db/client";
import { serverAudit } from "./control";
import type { TenantContext } from "./tenant";

/**
 * feat/chain-live: queue one chain-check job per payment of an entity (drizzle/0103), inside the caller's tenant
 * transaction, instead of reading the chain inside the "Run reconciliation" request (which timed out: HTTP 504).
 * A payment that already has an open (queued or running) job keeps it: nothing is queued twice. The worker
 * (chain-checks.ts) reads the chain and re-runs the reconciliation when the batch is finished.
 */
export interface QueuedChainChecks { batchId: string; queued: number; alreadyOpen: number }

export async function queueChainChecks(tx: Tx, ctx: TenantContext, entityId: string, orderIds?: readonly string[]): Promise<QueuedChainChecks> {
  const batchId = randomUUID();
  const ids = orderIds ?? (await tx.select({ orderId: t.invoices.orderId }).from(t.invoices)
    .where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.entityId, entityId), ne(t.invoices.status, "void")))).map((r) => r.orderId);
  if (!ids.length) return { batchId, queued: 0, alreadyOpen: 0 };
  let queued = 0;
  for (let i = 0; i < ids.length; i += 1_000) {
    const chunk = ids.slice(i, i + 1_000);
    const r = await tx.insert(t.chainCheckJobs).values(chunk.map((orderId) => ({ orgId: ctx.orgId, entityId, orderId, batchId, requestedBy: ctx.userId })))
      .onConflictDoNothing({ target: [t.chainCheckJobs.orgId, t.chainCheckJobs.orderId], where: sql`status in ('queued','running')` }).returning({ id: t.chainCheckJobs.id });
    queued += r.length;
  }
  if (queued) await serverAudit(tx, ctx, "merchant_chain_checks_queued", "merchant_entity", entityId, `Queued ${queued} chain check(s) for the worker`, { queued });
  return { batchId, queued, alreadyOpen: ids.length - queued };
}

/** Re-check the chain for one payment now ("Re-check chain" on the payment page). Returns its open job's id. */
export async function queueRecheck(tx: Tx, ctx: TenantContext, entityId: string, orderId: string): Promise<{ jobId: string; queued: boolean }> {
  const q = await queueChainChecks(tx, ctx, entityId, [orderId]);
  const [open] = await tx.select({ id: t.chainCheckJobs.id }).from(t.chainCheckJobs)
    .where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.orderId, orderId), inArray(t.chainCheckJobs.status, ["queued", "running"])));
  return { jobId: open?.id ?? "", queued: q.queued > 0 };
}
