import { createHash } from "node:crypto";
import { apiKeysCsvRows, webhookEndpointsCsvRows } from "@/lib/clearline/exports/developers-csv";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { listApiKeys } from "./api-keys";
import { serverAudit } from "./control";
import { withTenant, type TenantContext } from "./tenant";
import { webhooksView } from "./webhooks";

/**
 * B192: Developers > API keys and Webhook endpoints "Export CSV". Same readers and same rule as the screen (an Admin
 * with access to every entity; `listApiKeys` and `webhooksView` refuse anyone else, and RLS still applies). Audited
 * with the row count and SHA-256, as the deliveries export (B143) is.
 */
async function file(ctx: TenantContext, kind: "api-keys" | "webhook-endpoints", rows: string[][]) {
  const body = rows.map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n", n = rows.length - 1;
  const digest = createHash("sha256").update(body).digest("hex");
  const what = kind === "api-keys" ? `API keys CSV: ${n} key${n === 1 ? "" : "s"}` : `Webhook endpoints CSV: ${n} endpoint${n === 1 ? "" : "s"}`;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, kind === "api-keys" ? "api_keys_exported" : "webhook_endpoints_exported", "organization", ctx.orgId,
    `${what} (sha256 ${digest.slice(0, 12)}…)`, { format: "csv", counts: { rows: n }, sha256: digest }));
  return { body, sha256: digest, rows: n, fileName: `clearline-${kind}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

export async function apiKeysCsv(ctx: TenantContext) {
  return file(ctx, "api-keys", apiKeysCsvRows(await listApiKeys(ctx)));
}

export async function webhookEndpointsCsv(ctx: TenantContext) {
  return file(ctx, "webhook-endpoints", webhookEndpointsCsvRows((await webhooksView(ctx)).endpoints));
}
