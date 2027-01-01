import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { can } from "./authz";
import { serverAudit } from "./control";
import * as t from "./db/schema";
import { ratesView } from "./rates";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { ratesCsvRows } from "@/lib/clearline/merchant/rates-csv";

/**
 * v4 M3b Settings > "Recorded exchange rates" "Export CSV" (B163; brief design rules: every table exports). The same rows
 * the table shows (`ratesView`: this organisation's rates, only those for all entities or an entity in the member's
 * scope, newest first; every one, B378, where the screen lists the newest 500). Finance, an Approver or an Admin (merchant_export, as every other merchant
 * export). Audited on the organisation with the row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function ratesCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await ratesView(ctx, { all: true }); // B378: every rate, not only the newest the screen lists
  const names = new Map((await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select({ id: t.merchantEntities.id, name: t.merchantEntities.name }).from(t.merchantEntities).where(eq(t.merchantEntities.orgId, ctx.orgId)), { read: true })).map((e) => [e.id, e.name]));
  const body = ratesCsvRows(v.recorded, (id) => names.get(id)).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rates = v.recorded.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Recorded exchange rates CSV: ${rates} rate(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "exchange_rates", counts: { rates }, sha256: digest }));
  return { body, sha256: digest, rates, fileName: `clearline-exchange-rates-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
