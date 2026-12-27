import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { merchantShell } from "./merchant-ui";
import { gmtOffset, LEDGER_LABEL } from "./settings-view";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { entitiesCsvRows } from "@/lib/clearline/merchant/entities-csv";

/**
 * v4 M3b Settings > Entities "Export CSV" (B250). The same rows the table shows (`merchantShell`: this organisation's
 * entities, only those in the member's entity scope). Finance, an Approver or an Admin (merchant_export, as every other
 * merchant export); a provider organisation has no entities here and gets 404. Audited on the organisation with the
 * row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function entitiesCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const shell = await merchantShell(ctx);
  if (shell.kind !== "merchant") throw new AccessDenied(404, "Not found.");
  const body = entitiesCsvRows(shell.entities, { ledger: (k) => LEDGER_LABEL[k] ?? k, offset: gmtOffset }).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const entities = shell.entities.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Entities CSV: ${entities} entit${entities === 1 ? "y" : "ies"} (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "entities", counts: { entities }, sha256: digest }));
  return { body, sha256: digest, entities, fileName: `clearline-entities-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
