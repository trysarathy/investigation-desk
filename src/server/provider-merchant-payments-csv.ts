import "server-only";
import { createHash } from "node:crypto";
import { serverAudit } from "./control";
import { providerMerchantPayments } from "./provider";
import { type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { merchantFileSlug, providerMerchantPaymentsCsvRows } from "@/lib/clearline/merchant/provider-merchant-payments-csv";

/**
 * v4 M3b provider console > "<merchant>: payments" "Export CSV" (B158; brief design rules: every table exports). The same
 * rows as the screen, through the screen's own read (`providerMerchantPayments`): provider_console (Provider Admin and
 * Provider Ops), only this provider's merchants, and only while that merchant's Admin grants full access (403 otherwise,
 * 404 for any other merchant). Audited in the provider's log with the merchant id, row count and SHA-256 only. Its own
 * file, so it never collides with exports.ts or the Merchants export.
 */
export async function providerMerchantPaymentsCsv(ctx: TenantContext, merchantOrgId: string) {
  const v = await providerMerchantPayments(ctx, merchantOrgId);
  const body = providerMerchantPaymentsCsvRows(v.payments).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.payments.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Merchant payments CSV (${v.merchant.name}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "provider_merchant_payments", merchantOrgId: v.merchant.id, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-merchant-payments-${merchantFileSlug(v.merchant.name)}.csv`, contentType: "text/csv; charset=utf-8" };
}
