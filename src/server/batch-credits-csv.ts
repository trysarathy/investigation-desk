import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { batchBridge } from "./merchant";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { batchCreditsCsvRows } from "@/lib/clearline/merchant/batch-credits-csv";

/**
 * B262: Batch page "Bank credits considered" "Export CSV" (brief: every table exports). The same bank credits the page
 * lists (`batchBridge(...).view.candidates`: the same engine result and entity-scope check; another merchant's or an
 * out-of-scope batch is "Not found."). Finance, an Approver or an Admin (merchant_export). Audited with the batch id,
 * row count and SHA-256 only. Read only. Kept in its own file so it never collides with other export PRs in exports.ts.
 */
export async function batchCreditsCsv(ctx: TenantContext, batchId: string) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const b = await batchBridge(ctx, batchId);
  const credits = b.view.candidates;
  const body = batchCreditsCsvRows(b.batchId, b.currency, credits.map((c) => ({ ...c, amountMinor: String(c.amountMinor) }))).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "settlement_batch", b.batchId, `Batch bank credits CSV ${b.batchId}: ${credits.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "batch_credits", batchId: b.batchId, counts: { rows: credits.length }, sha256: digest }));
  const safe = b.batchId.replace(/[^A-Za-z0-9._-]/g, "_");
  return { body, sha256: digest, rows: credits.length, fileName: `clearline-batch-credits-${safe}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
