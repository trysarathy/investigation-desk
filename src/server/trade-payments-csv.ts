import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { tradeCaseDetail } from "./trade";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { tradePaymentsCsvRows } from "@/lib/trade/payments-csv";

/**
 * v4 M3b trade case "Payments > Linked records" "Export CSV" (B265). The same linked records the trade case page lists
 * (`tradeCaseDetail(...).payments`: trade finance on for the organisation, a member who reads the whole organisation,
 * the case in this organisation, otherwise "Not found." as the page). Finance, an Approver or an Admin (merchant_export,
 * as every other export). Audited with the case id, row count and SHA-256 only. Read only: it links or counts nothing.
 */
export async function tradePaymentsCsv(ctx: TenantContext, caseId: string) {
  const d = await tradeCaseDetail(ctx, caseId); // trade off, a scoped member or another organisation's case: 404 first
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const body = tradePaymentsCsvRows(d.case.reference, d.payments).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "trade_case", d.case.id, `Trade case payments CSV ${d.case.reference}: ${d.payments.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "trade_payments", caseId: d.case.id, counts: { rows: d.payments.length }, sha256: digest }));
  const safe = d.case.reference.replace(/[^A-Za-z0-9._-]/g, "_");
  return { body, sha256: digest, rows: d.payments.length, fileName: `clearline-trade-payments-${safe}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
