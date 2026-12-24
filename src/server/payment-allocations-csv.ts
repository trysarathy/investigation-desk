import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { paymentAllocations } from "./allocations";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { paymentAllocationsCsvRows } from "@/lib/clearline/merchant/payment-allocations-csv";

/**
 * v4 M3b payment allocations page > "Invoices covered (approved)" "Export CSV" (B162; brief design rules: every table
 * exports). The same approved allocations the page shows (`paymentAllocations`: the payment must be this organisation's
 * and in the member's entity scope, else Not found, as the page). Finance, an Approver or an Admin (merchant_export, as
 * every other merchant export). Audited on the organisation with the row count and SHA-256 only. Own file so it never
 * collides with exports.ts.
 */
export async function paymentAllocationsCsv(ctx: TenantContext, paymentId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const a = await paymentAllocations(ctx, paymentId);
  const body = paymentAllocationsCsvRows(paymentId, a.payment.currency, a.approved).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const allocations = a.approved.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Payment allocations CSV (${paymentId}): ${allocations} approved allocation(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "payment_allocations", paymentId, entityId: a.payment.entityId, counts: { allocations }, sha256: digest }));
  const safe = paymentId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return { body, sha256: digest, allocations, fileName: `clearline-payment-allocations-${ctx.orgSlug}-${safe}.csv`, contentType: "text/csv; charset=utf-8" };
}
