import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { merchantEntities, organizations, selfServeOrgs } from "../db/schema";
import { membershipsFor, withTenant, type Principal, type TenantContext } from "../tenant";

/**
 * v1/self-serve part A: reads of a SELF-SERVE organisation (one with a self_serve_orgs row, created by self sign-up),
 * through the runtime login and its row-level security (members read their own organisation's row only).
 */
export interface SelfServeOrg { orgId: string; ownerUserId: string; country: string; baseCurrency: string; createdAt: Date; timezone: string }

/** This organisation's self-serve row (with its time zone), or null when it is not a self-serve organisation. */
export async function selfServeOrgOf(ctx: Pick<TenantContext, "userId" | "orgId">): Promise<SelfServeOrg | null> {
  const [r] = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) =>
    tx.select({ orgId: selfServeOrgs.orgId, ownerUserId: selfServeOrgs.ownerUserId, country: selfServeOrgs.country, baseCurrency: selfServeOrgs.baseCurrency, createdAt: selfServeOrgs.createdAt, timezone: organizations.timezone })
      .from(selfServeOrgs).innerJoin(organizations, eq(organizations.id, selfServeOrgs.orgId))
      .where(and(eq(selfServeOrgs.orgId, ctx.orgId), isNull(selfServeOrgs.deletedAt))), { read: true });
  return r ?? null;
}

/**
 * Where a person who created an organisation by self sign-up lands when nothing is selected (a fresh sign-in): THEIR
 * organisation (never the shared sample company first), on Get started until it has its first entity.
 */
export async function ownSelfServeLanding(p: Principal): Promise<{ slug: string; getStarted: boolean } | null> {
  for (const m of await membershipsFor(p)) {
    if (m.role !== "admin" || m.kind !== "merchant" || m.dataMode !== "live") continue;
    const own = await selfServeOrgOf({ userId: p.userId, orgId: m.orgId });
    if (!own || own.ownerUserId !== p.userId) continue;
    const ents = await withTenant({ userId: p.userId, orgId: m.orgId }, (tx) => tx.select({ id: merchantEntities.id }).from(merchantEntities).where(eq(merchantEntities.orgId, m.orgId)).limit(1), { read: true });
    return { slug: m.slug, getStarted: ents.length === 0 };
  }
  return null;
}
