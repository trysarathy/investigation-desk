import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { listPeriods } from "./period-close";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { correctionsCsvRows } from "@/lib/clearline/merchant/corrections-csv";

/**
 * v4 M3b Close > "Month-end sign-off" corrections of locked months "Export CSV" (B257). The same rows the Close screen
 * shows for this entity, all of them where the screen lists the newest 200 (`listPeriods`: the entity must be in the member's scope and organisation, else Not found).
 * Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited with the row count and
 * SHA-256 only. Read only: nothing about a lock or a correction changes.
 */
export async function correctionsCsv(ctx: TenantContext, entityId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await listPeriods(ctx, entityId, { all: true }); // B373: every correction, not only the newest the screen lists
  const body = correctionsCsvRows(entityId, v.corrections).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.corrections.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Corrections of locked months CSV (${entityId}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "period_corrections", entityId, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-corrections-${ctx.orgSlug}-${entityId}.csv`, contentType: "text/csv; charset=utf-8" };
}
