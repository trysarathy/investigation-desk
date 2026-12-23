import "server-only";
import { createHash } from "node:crypto";
import { serverAudit } from "./control";
import { providerPilotMetrics } from "./provider";
import { type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { providerPilotCsvRows } from "@/lib/clearline/merchant/provider-pilot-csv";

/**
 * v4 M3b provider console > Pilot metrics > Per merchant "Export CSV" (B156; brief design rules: every table exports).
 * The same rows the screen shows (`providerPilotMetrics`: provider_console, so Provider Admin and Provider Ops only, and
 * only this provider's own merchants through provider_pilot_metrics). Aggregates only. Audited with the row count and
 * SHA-256 only. Its own file, so it never collides with exports.ts or the Merchants export (B155).
 */
export async function providerPilotCsv(ctx: TenantContext) {
  const v = await providerPilotMetrics(ctx);
  const body = providerPilotCsvRows(v.merchants).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.merchants.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Provider pilot metrics CSV: ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "provider_pilot", counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-provider-pilot-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
