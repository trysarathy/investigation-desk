import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { closeCockpitView } from "./merchant";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { closeTypesCsvRows } from "@/lib/clearline/merchant/close-types-csv";

/**
 * v4 M3b Close > "Open exceptions by type" "Export CSV" (B159; brief design rules: every table exports). The same rows
 * the Close screen shows for this entity and month (`closeCockpitView`: the entity must be in the member's scope, the
 * month must be YYYY-MM). Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited
 * with the row count and SHA-256 only. The Overview's "Exceptions by type" card links the same file (B168). Kept out of exports.ts so it never collides there.
 */
export async function closeTypesCsv(ctx: TenantContext, entityId: string, month: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const cc = await closeCockpitView(ctx, entityId, month);
  const body = closeTypesCsvRows(entityId, month, cc.currency, cc.exceptionsByType, cc.oldestOpenedAt).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = cc.exceptionsByType.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Open exceptions by type CSV (${entityId}, ${month}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "close_exceptions_by_type", entityId, month, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-open-exceptions-by-type-${ctx.orgSlug}-${entityId}-${month}.csv`, contentType: "text/csv; charset=utf-8" };
}
