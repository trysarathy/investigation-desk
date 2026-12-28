import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { monthEnd } from "./merchant";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { netMovementCsvRows } from "@/lib/clearline/merchant/net-movement-csv";

/**
 * v4 M3b Close > "Net movement by account if every proposal were posted" "Export CSV" (B266; brief design rules:
 * every table exports). The same balances the Close screen shows for this entity and month (`monthEnd`: the entity
 * must be in the member's scope, the month must be YYYY-MM). Finance, an Approver or an Admin (merchant_export, as every
 * other merchant export). Read only: it posts nothing. Audited with the row count and SHA-256 only.
 */
export async function netMovementCsv(ctx: TenantContext, entityId: string, month: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await monthEnd(ctx, entityId, month);
  const body = netMovementCsvRows(entityId, month, v.currency, v.balances).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = Object.keys(v.balances).length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Net movement by account CSV (${entityId}, ${month}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "close_net_movement", entityId, month, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-net-movement-by-account-${ctx.orgSlug}-${entityId}-${month}.csv`, contentType: "text/csv; charset=utf-8" };
}
