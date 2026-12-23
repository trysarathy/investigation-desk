import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { uploadsOverview } from "./upload-ui";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { uploadsCsvRows } from "@/lib/clearline/merchant/uploads-view";

/**
 * v4 M3b Uploads "Export CSV" (B147; brief design rules: every table exports). The same list the Uploads screen shows
 * (`uploadsOverview`: every upload not deleted, newest first, the member's entity scope applied), in the screen's words.
 * File names and counts only, never a file's contents. Finance, an Approver or an Admin (merchant_export, as every other
 * merchant export). Audited with the row count and SHA-256 only. Kept out of exports.ts so it never collides with the
 * other open export PRs there.
 */
export async function uploadsCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const { uploads } = await uploadsOverview(ctx);
  const body = uploadsCsvRows(uploads).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Uploads CSV: ${uploads.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "uploads", counts: { rows: uploads.length }, sha256: digest }));
  return { body, sha256: digest, rows: uploads.length, fileName: `clearline-uploads-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
