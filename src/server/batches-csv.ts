import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { listBatches } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { batchesCsvRows } from "@/lib/clearline/merchant/batches-csv";

/**
 * v4 M3b Settlement batches "Export CSV" (B148; brief design rules: every table exports). The same list the Batches
 * screen shows (`listBatches`: the member's entity scope applied, provider day then batch id), with the tie and settled
 * state the engine computes. Finance, an Approver or an Admin (merchant_export, as every other merchant export).
 * Audited with the row count and SHA-256 only. Kept out of exports.ts so it never collides with other export PRs there.
 */
export async function batchesCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const batches = await listBatches(ctx);
  const body = batchesCsvRows(batches).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Settlement batches CSV: ${batches.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "batches", counts: { rows: batches.length }, sha256: digest }));
  return { body, sha256: digest, rows: batches.length, fileName: `clearline-batches-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
