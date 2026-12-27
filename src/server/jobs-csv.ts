import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { listJobs } from "./job-queue";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { JOBS_CSV_MAX, jobsCsvRows } from "@/lib/clearline/merchant/jobs-csv";

/**
 * v4 M3b Runs > Job queue "Export CSV" (B253). The same rows the queue reads (listJobs: this organisation's jobs,
 * newest first, entity scope kept; a job of the whole organisation only for a member with every entity), up to 100.
 * Only Finance, an Approver or an Admin (merchant_export, as every merchant export). Audited on the organisation with
 * the row count and SHA-256 only. Read-only: exporting queues, retries or cancels nothing.
 */
export async function jobsCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const { jobs } = await listJobs(ctx, { limit: JOBS_CSV_MAX });
  const body = jobsCsvRows(jobs).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const n = jobs.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Job queue CSV: ${n} job${n === 1 ? "" : "s"} (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "jobs", counts: { jobs: n }, sha256: digest }));
  return { body, sha256: digest, jobs: n, fileName: `clearline-jobs-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
