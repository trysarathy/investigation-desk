import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { merchantPaymentDetail } from "./merchant";
import type { StoredExplanation } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import type { FiatLedgerLike } from "@/lib/clearline/merchant/fiat-value";
import { paymentDifferencesCsvRows } from "@/lib/clearline/merchant/payment-differences-csv";

/**
 * v4 M3b payment page > "Differences" "Export CSV" (B259). The same rows the payment page shows (`merchantPaymentDetail`:
 * the current decision's differences; the payment must be this organisation's and in the member's entity scope, else
 * Not found, as the page). Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited on
 * the organisation with the row count and SHA-256 only. Read only.
 */
export async function paymentDifferencesCsv(ctx: TenantContext, orderId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const d = await merchantPaymentDetail(ctx, orderId);
  const diffs = (d.explanation as unknown as StoredExplanation).differences ?? [];
  const body = paymentDifferencesCsvRows(orderId, diffs, d.parts.ledger as FiatLedgerLike).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = diffs.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Payment differences CSV (${orderId}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "payment_differences", orderId, entityId: (d.invoice as { entityId: string }).entityId, counts: { rows }, sha256: digest }));
  const safe = orderId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return { body, sha256: digest, rows, fileName: `clearline-payment-differences-${ctx.orgSlug}-${safe}.csv`, contentType: "text/csv; charset=utf-8" };
}
