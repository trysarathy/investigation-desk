import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { postingRulesStatus } from "./posting-rules";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { postingRulesCsvRows } from "@/lib/clearline/merchant/posting-rules-csv";

/**
 * v4 M6 / M3b Posting rules sign-off "Export CSV" (B157; brief design rules: every table exports). The catalogue the page
 * shows (`postingRulesStatus`), for Finance, an Approver or an Admin (`merchant_export`, as every merchant export).
 * Exporting signs nothing and changes nothing; it is audited with the version, the catalogue's SHA-256, the line count
 * and the file's SHA-256. Its own file, so it never collides with exports.ts.
 */
export async function postingRulesCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const { catalogue: cat } = await postingRulesStatus(ctx);
  const rows = postingRulesCsvRows(cat);
  const body = rows.map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const lines = rows.length - 1;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Posting rules ${cat.version} CSV: ${lines} line(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "posting_rules", version: cat.version, catalogueSha256: cat.sha256, counts: { rows: lines }, sha256: digest }));
  return { body, sha256: digest, rows: lines, version: cat.version, fileName: `clearline-posting-rules-${cat.version}.csv`, contentType: "text/csv; charset=utf-8" };
}
