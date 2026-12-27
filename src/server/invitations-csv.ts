import "server-only";
import { createHash } from "node:crypto";
import { isAppRole, ROLE_LABELS } from "./authz";
import { serverAudit } from "./control";
import { withProvisioning } from "./db/provisioning";
import { RequestRefused } from "./errors";
import { requireMemberAdmin, type PendingInvitation } from "./onboarding/members";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { invitationsCsvRows } from "@/lib/clearline/merchant/invitations-csv";

/**
 * v4 M3b Admin > Pending invitations "Export CSV" (B252). The same rows the table shows (prov_setup_state: this
 * organisation's open invitations, as the members page reads them). Only an Admin with access to every entity, the
 * same check as the page and as inviting (requireMemberAdmin); a deployment with no provisioning connection has no
 * invitations here and answers not-found. Audited on the organisation with the row count and SHA-256 only.
 */
export async function invitationsCsv(ctx: TenantContext) {
  requireMemberAdmin(ctx);
  let invitations: PendingInvitation[];
  try {
    const [state] = await withProvisioning({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => tx.call("prov_setup_state", []));
    invitations = (state.prov_setup_state as { invitations: PendingInvitation[] }).invitations;
  } catch (e) {
    if (e instanceof RequestRefused && e.code === "PROVISIONING_NOT_CONFIGURED") throw new AccessDenied(404, "Invitations are not available on this deployment.");
    throw e;
  }
  const body = invitationsCsvRows(invitations, (r) => (isAppRole(r) ? ROLE_LABELS[r] : r)).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  const n = invitations.length;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Pending invitations CSV: ${n} invitation${n === 1 ? "" : "s"} (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "invitations", counts: { invitations: n }, sha256: digest }));
  return { body, sha256: digest, invitations: n, fileName: `clearline-invitations-${ctx.orgSlug}.csv`, contentType: "text/csv; charset=utf-8" };
}
