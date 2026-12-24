import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { depthsView } from "./wallets";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { depthsCsvRows } from "@/lib/clearline/merchant/depths-csv";

/**
 * v4 M3b "Confirmation depth" "Export CSV" (B166), on Wallets and Settings > Confirmation depths. The same rows the
 * card shows (`depthsView`: this organisation's network settings with the environment's raise and each reader's
 * finality rule). Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited on the
 * organisation with the row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function depthsCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const rows = await depthsView(ctx);
  const body = depthsCsvRows(rows).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const networks = rows.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Confirmation depth CSV: ${networks} network(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "confirmation_depths", counts: { networks }, sha256: digest }));
  return { body, sha256: digest, networks, fileName: `clearline-confirmation-depths-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
