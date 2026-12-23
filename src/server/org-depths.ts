import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { depthProblem, DEPTH_MAX } from "@/lib/clearline/merchant/org-depths";
import { can } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import * as t from "./db/schema";
import { RequestRefused } from "./errors";
import { stampNow } from "./live-clock";
import { networkFloorsOf } from "./network-config";
import { AccessDenied, requireUnscoped, withTenant, type TenantContext } from "./tenant";

/**
 * v4 Settings > Confirmation depths (B134): an Admin with access to every entity raises the depth a network needs before
 * a transfer counts as final for this organisation. Never below the network's minimum (refused here and by the
 * database, drizzle/0137), one revision at a time, written to the audit log. Every reader of networkConfigOf (the chain
 * check, the matching run, the hand-over from the continuous reader, the screens) uses the new depth on its next read.
 */
export const DepthChange = z.object({ network: z.string().min(1).max(40), confirmations: z.number().int().min(1).max(DEPTH_MAX), expectedRevision: z.number().int().min(0) }).strict();

export interface DepthSetting { network: string; displayName: string; floor: number; own: number | null; revision: number; enabled: boolean }

/** Each network with its minimum and this organisation's own depth (null when none was saved). Any member may read it. */
export async function depthSettings(ctx: TenantContext): Promise<DepthSetting[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const floors = await networkFloorsOf(tx, ctx.orgId);
    const own = await tx.select().from(t.orgNetworkDepth).where(eq(t.orgNetworkDepth.orgId, ctx.orgId));
    return floors.map((n) => {
      const o = own.find((x) => x.network === n.network);
      return { network: n.network, displayName: n.displayName, floor: n.confirmationsRequired, own: o?.confirmationsRequired ?? null, revision: o?.revision ?? 0, enabled: n.enabled };
    }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.network.localeCompare(b.network));
  }, { read: true });
}

export async function setOrgDepth(ctx: TenantContext, input: z.input<typeof DepthChange>, idempotencyKey: string) {
  if (!can(ctx.role, "manage_policy")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  requireUnscoped(ctx);
  const c = DepthChange.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "org_network_depth", ...c }, async () => {
    const floor = (await networkFloorsOf(tx, ctx.orgId)).find((n) => n.network === c.network);
    if (!floor) throw new RequestRefused(422, "UNKNOWN_NETWORK", "Clearline does not read that network.");
    const problem = depthProblem(c.confirmations, floor.confirmationsRequired);
    if (problem) throw new RequestRefused(422, "DEPTH_TOO_LOW", problem);
    const D = t.orgNetworkDepth;
    const [before] = await tx.select().from(D).where(and(eq(D.orgId, ctx.orgId), eq(D.network, c.network))).for("update");
    if ((before?.revision ?? 0) !== c.expectedRevision) throw new RequestRefused(409, "STALE_DEPTH", "Someone changed this depth since you opened the page. Reload it and try again.");
    const revision = c.expectedRevision + 1;
    if (before) await tx.update(D).set({ confirmationsRequired: c.confirmations, revision, updatedByUserId: ctx.userId, updatedAt: stampNow() }).where(and(eq(D.orgId, ctx.orgId), eq(D.network, c.network)));
    else await tx.insert(D).values({ orgId: ctx.orgId, network: c.network, confirmationsRequired: c.confirmations, revision, updatedByUserId: ctx.userId });
    await serverAudit(tx, ctx, "confirmation_depth_set", "network", c.network,
      `Confirmation depth for ${floor.displayName}: ${before ? `${before.confirmationsRequired} → ` : ""}${c.confirmations} blocks (minimum ${floor.confirmationsRequired})`,
      { network: c.network, before: before?.confirmationsRequired ?? null, after: c.confirmations, floor: floor.confirmationsRequired, revision });
    return { status: 200, body: { network: c.network, confirmations: c.confirmations, revision } };
  }));
}
