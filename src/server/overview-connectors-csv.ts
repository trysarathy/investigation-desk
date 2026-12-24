import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { overviewView } from "./overview";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { overviewConnectorsCsvRows } from "@/lib/clearline/merchant/overview-connectors-csv";

/**
 * v4 M3b Overview > "Connectors" "Export CSV" (B165; brief design rules: every table exports). The same rows the
 * Overview shows for this entity and month (`overviewView`: the entity must be in the member's scope, else Not found).
 * Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited with the row count and
 * SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function overviewConnectorsCsv(ctx: TenantContext, entityId: string, month: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const ov = await overviewView(ctx, entityId, month);
  const body = overviewConnectorsCsvRows(entityId, month, ov.connectors).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = ov.connectors.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Overview connectors CSV (${entityId}, ${month}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "overview_connectors", entityId, month, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-connectors-${ctx.orgSlug}-${entityId}-${month}.csv`, contentType: "text/csv; charset=utf-8" };
}
