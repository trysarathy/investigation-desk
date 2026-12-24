import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { exceptionDetail } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { exceptionRequestsCsvRows } from "@/lib/clearline/merchant/exception-requests-csv";

/**
 * v4 M3b exception page > "Resolution requests" "Export CSV" (B161; brief design rules: every table exports). The same
 * rows the exception page shows (`exceptionDetail`: the exception must be this organisation's and in the member's entity
 * scope, else Not found, as the page). Finance, an Approver or an Admin (merchant_export, as every other merchant export).
 * Audited on the organisation with the row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function exceptionRequestsCsv(ctx: TenantContext, exceptionId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const d = await exceptionDetail(ctx, exceptionId);
  const body = exceptionRequestsCsvRows(exceptionId, d.requests).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const requests = d.requests.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Exception resolution requests CSV (${exceptionId}): ${requests} request(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "exception_requests", exceptionId, orderId: d.exception.orderId, counts: { requests }, sha256: digest }));
  const safe = exceptionId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return { body, sha256: digest, requests, fileName: `clearline-exception-requests-${ctx.orgSlug}-${safe}.csv`, contentType: "text/csv; charset=utf-8" };
}
