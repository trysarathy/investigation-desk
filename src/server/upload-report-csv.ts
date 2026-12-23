import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { validationReport } from "./uploads";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { uploadReportCsvRows, type ReportCsvRow } from "@/lib/clearline/merchant/upload-report-csv";

const STATUSES = ["accepted", "warning", "rejected", "duplicate"] as const;
type Status = (typeof STATUSES)[number];
export const reportStatusOf = (v: string | null): Status | undefined => (STATUSES as readonly string[]).includes(v ?? "") ? (v as Status) : undefined;

/**
 * v4 M3b (B153; brief design rules: every table exports): an upload's validation report as CSV, every row of it (or
 * only one status, as the screen's filter), in the report's order. Built from `validationReport`, so the upload must
 * be one the member may open (entity scope applied, another merchant's is not found). Row numbers, statuses and
 * reasons only, never a cell value: the report stays safe to keep after the file itself is deleted. Finance, an
 * Approver or an Admin (merchant_export). Audited with the upload id, row count and SHA-256 only.
 */
export async function uploadReportCsv(ctx: TenantContext, uploadId: string, status?: Status) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const pageSize = 500;
  const first = await validationReport(ctx, uploadId, { page: 1, pageSize, status });
  const rows: ReportCsvRow[] = [...first.rows];
  for (let page = 2; (page - 1) * pageSize < first.total; page++) rows.push(...(await validationReport(ctx, uploadId, { page, pageSize, status })).rows);
  const body = uploadReportCsvRows(first.upload.fileType, rows).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "upload", uploadId, `Validation report CSV: ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "upload_report", uploadId, ...(status ? { status } : {}), counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, rows: rows.length, fileName: `clearline-upload-report-${uploadId.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
