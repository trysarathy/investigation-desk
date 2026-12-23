import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { batchBridge } from "./merchant";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { batchBridgeCsvRows } from "@/lib/clearline/merchant/batch-bridge-csv";
import { differenceLabel } from "@/lib/clearline/merchant/difference-labels";

/**
 * v4 M3b Batch bridge "Export CSV" (B149; brief design rules: every table exports). The steps the Batch page's bridge
 * table shows (`batchBridge`: the same engine result, the member's entity scope checked; another merchant's or an
 * out-of-scope batch is "Not found."). Finance, an Approver or an Admin (merchant_export). Audited with the batch id,
 * row count and SHA-256 only. Kept out of exports.ts so it never collides with other export PRs there.
 */
export async function batchBridgeCsv(ctx: TenantContext, batchId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const b = await batchBridge(ctx, batchId);
  const body = batchBridgeCsvRows(b.batchId, b.currency, b.lines, differenceLabel).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "settlement_batch", b.batchId, `Batch bridge CSV ${b.batchId}: ${b.lines.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "batch_bridge", batchId: b.batchId, counts: { rows: b.lines.length }, sha256: digest }));
  const safe = b.batchId.replace(/[^A-Za-z0-9._-]/g, "_");
  return { body, sha256: digest, rows: b.lines.length, fileName: `clearline-batch-${safe}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
