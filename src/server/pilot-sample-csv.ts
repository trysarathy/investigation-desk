import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { pilotSample } from "./provider";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { pilotSampleCsvRows } from "@/lib/clearline/merchant/pilot-sample-csv";

/**
 * v4 M3b Pilot metrics > "Reviewed sample" "Export CSV" (B154; brief design rules: every table exports). The same rows
 * the screen shows (`pilotSample`: the member's entity scope, this organisation only). Finance, an Approver or an Admin
 * (merchant_export, as every other merchant export). Audited with the row count and SHA-256 only. Its own file, so it
 * never collides with exports.ts.
 */
export async function pilotSampleCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await pilotSample(ctx);
  const body = pilotSampleCsvRows(v.sample).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.sample.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Pilot reviewed sample CSV: ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "pilot_reviewed_sample", counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-pilot-sample-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
