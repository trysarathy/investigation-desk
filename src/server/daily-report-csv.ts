import "server-only";
import { createHash } from "node:crypto";
import { can } from "./authz";
import { serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { dailyReports } from "./merchant";
import { merchantShell } from "./merchant-ui";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { dailyReportCsvRows, type DailyReportCsvInput } from "@/lib/clearline/merchant/daily-report-csv";

/**
 * v4 M3b Daily report > "Per entity" "Export CSV" (B164; brief design rules: every table exports). The same rows the
 * Daily report shows for this merchant day: the entities in the member's scope (`merchantShell`), only one if the page
 * is filtered to it, and only those with data on that day, each with `dailyReports`' counts. An entity outside the
 * member's scope or unknown is Not found, as the page. Finance, an Approver or an Admin (merchant_export, as every other
 * merchant export). Audited with the row count and SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function dailyReportCsv(ctx: TenantContext, date: string, entityId: string | null) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RequestRefused(422, "BAD_DATE", "Use YYYY-MM-DD.");
  const shell = await merchantShell(ctx);
  if (shell.kind !== "merchant") throw new AccessDenied(404, "Not found.");
  const sel = entityId ? shell.entities.find((e) => e.id === entityId) : null;
  if (entityId && !sel) throw new AccessDenied(404, "Not found.");
  const scope = (sel ? [sel] : shell.entities).filter((e) => e.days.includes(date));
  const input: DailyReportCsvInput[] = [];
  for (const e of scope) {
    const r = (await dailyReports(ctx, e.id, [date])).get(date)!;
    input.push({ entityId: e.id, entity: e.name, timezone: e.timezone, payments: r.payments, settlements: r.settlements, settlementsTied: r.settlementsTied, settlementsSettled: r.settlementsSettled, exceptions: r.exceptions, writeoffsAwaitingApproval: r.writeoffsAwaitingApproval });
  }
  const body = dailyReportCsvRows(date, input).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const rows = input.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Daily report CSV (${date}${sel ? `, ${sel.id}` : ""}): ${rows} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "daily_report", date, entityId: sel?.id ?? null, counts: { rows }, sha256: digest }));
  return { body, sha256: digest, rows, fileName: `clearline-daily-report-${ctx.orgSlug}-${sel ? `${sel.id}-` : ""}${date}.csv`, contentType: "text/csv; charset=utf-8" };
}
