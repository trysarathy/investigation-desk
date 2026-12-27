import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { listRuns } from "./runs";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { ruleNoticesCsvRows } from "@/lib/clearline/merchant/rule-notices-csv";

/**
 * v4 M3b Runs > "Rule change would differ" "Export CSV" (B258). The same rows the Runs screen shows (`listRuns`: this
 * organisation, the member's entity scope, the newest 100). Finance, an Approver or an Admin (merchant_export, as every
 * other merchant export). Audited with the row count and SHA-256 only. Read only: no decision or notice changes.
 */
export async function ruleNoticesCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await listRuns(ctx, { limit: 1 });
  const body = ruleNoticesCsvRows(v.notices).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = v.notices.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Rule-change notices CSV: ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "rule_change_notices", counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-rule-change-notices-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
