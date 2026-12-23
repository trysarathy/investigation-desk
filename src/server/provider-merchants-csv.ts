import "server-only";
import { createHash } from "node:crypto";
import { serverAudit } from "./control";
import { providerMerchants } from "./provider";
import { type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { providerMerchantsCsvRows } from "@/lib/clearline/merchant/provider-merchants-csv";

/**
 * v4 M3b provider console > Merchants "Export CSV" (B155; brief design rules: every table exports). The same rows the
 * Merchants screen shows (`providerMerchants`: provider_console, so Provider Admin and Provider Ops only, and only this
 * provider's own merchants through provider_merchant_health). Aggregates only: the file holds nothing the table does
 * not. Audited with the row count and SHA-256 only. Its own file, so it never collides with exports.ts.
 */
export async function providerMerchantsCsv(ctx: TenantContext) {
  const v = await providerMerchants(ctx);
  const body = providerMerchantsCsvRows(v.merchants).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.merchants.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Provider merchants CSV: ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "provider_merchants", counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-provider-merchants-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
