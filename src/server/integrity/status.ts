import "server-only";
import { sql } from "drizzle-orm";
import { can } from "../authz";
import { AccessDenied, type TenantContext, withTenant } from "../tenant";
import { recentRoots } from "./roots";
import { signingKey } from "./signing";

/**
 * ledger-grade: the Evidence page's integrity panel: the audit chain checked inside the database (audit_chain_verify,
 * every event of the organisation, whatever the member's own row visibility; counts and the first break only) and
 * the latest daily Merkle roots. Finance, an Approver or an Admin (merchant_export), like the packs.
 */
export async function integrityStatus(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const v = (await tx.execute(sql`select * from audit_chain_verify(${ctx.orgId}::uuid)`)).rows[0] as Record<string, string | null>;
    const roots = await recentRoots(tx, ctx.orgId, 7);
    const key = signingKey();
    return {
      chain: { ok: v.first_break === null, entries: Number(v.entries ?? 0), erased: Number(v.erased ?? 0), firstBreak: v.first_break === null ? null : Number(v.first_break), reason: v.reason, headHash: v.head_hash },
      roots: roots.map((r) => ({ day: r.day, root: r.root, leafCount: r.leafCount, signed: !!r.signature, keyId: r.keyId, computedBy: r.computedBy, computedAt: r.computedAt.toISOString() })),
      keyId: key?.keyId ?? null,
    };
  }, { read: true });
}
