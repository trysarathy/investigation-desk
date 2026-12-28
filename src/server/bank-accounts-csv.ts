import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { can } from "./authz";
import { serverAudit } from "./control";
import { merchantShell } from "./merchant-ui";
import * as t from "./db/schema";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { bankAccountsCsvRows } from "@/lib/clearline/merchant/bank-accounts-csv";

/**
 * v4 M3b Setup > Bank accounts "Export CSV" (B260). This organisation's bank accounts (RLS), only those of entities in
 * the member's entity scope (the entities `merchantShell` returns), active and closed. Read with the app role, not the
 * provisioning role, so the file works wherever the app does. Finance, an Approver or an Admin (merchant_export, as
 * every other merchant export); a provider organisation gets 404. Audited on the organisation with the row count and
 * SHA-256 only. Own file so it never collides with exports.ts.
 */
export async function bankAccountsCsv(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
  const shell = await merchantShell(ctx);
  if (shell.kind !== "merchant") throw new AccessDenied(404, "Not found.");
  const ids = shell.entities.map((e) => e.id);
  const accts = ids.length === 0 ? [] : await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.select().from(t.bankAccounts)
    .where(and(eq(t.bankAccounts.orgId, ctx.orgId), inArray(t.bankAccounts.entityId, ids))).orderBy(asc(t.bankAccounts.entityId), asc(t.bankAccounts.displayName)));
  const body = bankAccountsCsvRows(accts.map((a) => ({ entityId: a.entityId, name: a.displayName, currency: a.currency, last4: a.accountLast4, bankName: a.bankName, bic: a.bic, status: a.status, createdAt: a.createdAt, closedAt: a.closedAt })))
    .map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const accounts = accts.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Bank accounts CSV: ${accounts} account${accounts === 1 ? "" : "s"} (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "bank_accounts", counts: { accounts }, sha256: digest }));
  return { body, sha256: digest, accounts, fileName: `clearline-bank-accounts-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
