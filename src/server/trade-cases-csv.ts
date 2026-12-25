import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { listTradeCases } from "./trade";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { tradeCasesCsvRows } from "@/lib/trade/cases-csv";

/**
 * v4 M3b Trade cases "Export CSV" (B190). The same cases the Trade cases screen lists (`listTradeCases`: trade finance on
 * for the organisation, a member who reads the whole organisation, newest first). Finance, an Approver or an Admin
 * (merchant_export, as every other export). Audited with the row count and SHA-256 only. Never a document's contents.
 */
export async function tradeCasesCsv(ctx: TenantContext) {
  const cases = await listTradeCases(ctx); // trade off, or an entity-scoped member: 404 first, as the page
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const body = tradeCasesCsvRows(cases).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Trade cases CSV: ${cases.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "trade_cases", counts: { rows: cases.length }, sha256: digest }));
  return { body, sha256: digest, rows: cases.length, fileName: `clearline-trade-cases-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
