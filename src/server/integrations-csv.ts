import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { integrationsView } from "./integrations";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { integrationLedgersCsvRows, integrationSourcesCsvRows } from "@/lib/clearline/merchant/integrations-csv";

export type IntegrationsTable = "sources" | "ledgers";

/**
 * v4 M3b Integrations "Export CSV" for the "Data sources" and "Accounting systems" tables (B251; brief design rules:
 * every table exports). The same rows the screen shows (`integrationsView`, entity scope applied). Finance, an Approver
 * or an Admin (merchant_export, as every other merchant export). Audited on the organisation with the row count and
 * SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function integrationsCsv(ctx: TenantContext, table: IntegrationsTable) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const v = await integrationsView(ctx);
  const cells = table === "sources" ? integrationSourcesCsvRows(v.sources) : integrationLedgersCsvRows(v.ledgers);
  const body = cells.map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = cells.length - 1;
  const name = table === "sources" ? "Data sources" : "Accounting systems";
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Integrations ${name} CSV: ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `integrations_${table}`, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-${table === "sources" ? "data-sources" : "accounting-systems"}-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
