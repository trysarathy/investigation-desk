import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { monthEndView } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { receivableCsvRows } from "@/lib/clearline/merchant/receivable-csv";

/**
 * v4 M3b Close > "Confirmed but not settled (receivable from the provider)" "Export CSV" (B151; brief design rules: every
 * table exports). The same rows the Close screen shows for this entity and month (`monthEndView`: the entity must be in
 * the member's scope, the month must be YYYY-MM). Finance, an Approver or an Admin (merchant_export, as every other
 * merchant export). Audited with the row count and SHA-256 only. Kept out of exports.ts so it never collides there.
 */
export async function receivableCsv(ctx: TenantContext, entityId: string, month: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await monthEndView(ctx, entityId, month, null);
  const body = receivableCsvRows(entityId, month, v.currency, v.receivableFromProvider).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.receivableFromProvider.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Receivable from the provider CSV (${entityId}, ${month}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "receivable_from_provider", entityId, month, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-receivable-${ctx.orgSlug}-${entityId}-${month}.csv`, contentType: "text/csv; charset=utf-8" };
}
