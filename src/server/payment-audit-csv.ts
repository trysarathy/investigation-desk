import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { paymentContext } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { paymentAuditCsvRows } from "@/lib/clearline/merchant/payment-audit-csv";

/**
 * v4 M3b payment page > "Audit history" "Export CSV" (B160; brief design rules: every table exports). The same rows the
 * payment page shows (`paymentContext`: the payment must be this organisation's and in the member's entity scope, else
 * Not found, as the page). Finance, an Approver or an Admin (merchant_export, as every other merchant export). Audited on
 * the organisation with the row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function paymentAuditCsv(ctx: TenantContext, orderId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const c = await paymentContext(ctx, orderId);
  const body = paymentAuditCsvRows(orderId, c.audit).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = c.audit.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Payment audit history CSV (${orderId}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "payment_audit", orderId, entityId: c.entityId, counts: { rows }, sha256: digest }));
  const safe = orderId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return { body, sha256: digest, rows, fileName: `clearline-payment-audit-${ctx.orgSlug}-${safe}.csv`, contentType: "text/csv; charset=utf-8" };
}
