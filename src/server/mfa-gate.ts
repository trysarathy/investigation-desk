import "server-only";
import { eq } from "drizzle-orm";
import { freshlyAuthenticated } from "./auth-constants";
import type { SessionInfo } from "./auth";
import { orgSecuritySettings, selfServeOrgs } from "./db/schema";
import { RequestRefused } from "./errors";
import type { AppRole } from "./authz";
import { withTenant, type TenantContext } from "./tenant";

/**
 * The MFA gate (v1 phase 1.2, security control — strengthens). Runs on every /control page and /api/control request
 * after the organisation is resolved (src/server/control-page.ts, src/server/control-http.ts), so no route can skip it:
 *
 * - An Admin, an Approver or an Auditor (v1 phase 4) must have MFA (a passkey or a verified authenticator app). Until then
 *   every page sends them to /control/security to set it up and every API answers 403 MFA_ENROLLMENT_REQUIRED.
 * - An organisation may require MFA for every member (org_security_settings.require_mfa_all, set by an Admin).
 * - A user who HAS MFA must have proved it in this session; a session without that proof (it could only come from a
 *   path that did not ask for it) answers 403 MFA_VERIFICATION_REQUIRED until a step-up.
 */
export const MFA_REQUIRED_ROLES: readonly AppRole[] = ["admin", "approver", "auditor"];

export class MfaRequired extends RequestRefused {}

export async function orgRequiresMfaForAll(ctx: { userId: string; orgId: string }): Promise<boolean> {
  const rows = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) =>
    tx.select({ all: orgSecuritySettings.requireMfaAll }).from(orgSecuritySettings).where(eq(orgSecuritySettings.orgId, ctx.orgId)), { read: true });
  return rows[0]?.all === true;
}

/** Whether this member must have MFA in this organisation. */
export async function mfaRequiredFor(ctx: TenantContext): Promise<boolean> {
  return MFA_REQUIRED_ROLES.includes(ctx.role) || (await orgRequiresMfaForAll(ctx));
}

/**
 * v1/self-serve: the GRACE PERIOD. The person who created an organisation by self sign-up (its owner, an Admin) may use
 * it for MFA_GRACE_HOURS after the organisation was created before setting up a second factor; then the gate applies
 * as for everyone. Nobody else gets one: invited Admins, Approvers and Auditors (and an owner whose role or
 * organisation changed) are held at once, exactly as before. Pure, for the gate and the screens.
 */
export const MFA_GRACE_HOURS = 24;
export const mfaGraceUntil = (orgCreatedAt: Date): Date => new Date(orgCreatedAt.getTime() + MFA_GRACE_HOURS * 3600_000);
export const inMfaGrace = (orgCreatedAt: Date, now = Date.now()): boolean => now < mfaGraceUntil(orgCreatedAt).getTime();

/** The end of this member's grace period in this organisation, or null (not its self-serve owner, or it has ended). */
export async function selfServeMfaGrace(ctx: Pick<TenantContext, "userId" | "orgId" | "role">, now = Date.now()): Promise<Date | null> {
  if (ctx.role !== "admin") return null;
  const [r] = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) =>
    tx.select({ createdAt: selfServeOrgs.createdAt, owner: selfServeOrgs.ownerUserId, deletedAt: selfServeOrgs.deletedAt, suspendedAt: selfServeOrgs.suspendedAt })
      .from(selfServeOrgs).where(eq(selfServeOrgs.orgId, ctx.orgId)), { read: true });
  if (!r || r.owner !== ctx.userId || r.deletedAt || r.suspendedAt || !inMfaGrace(r.createdAt, now)) return null;
  return mfaGraceUntil(r.createdAt);
}

/** The grace period a request passed the gate under (the merchant layout shows its countdown banner). */
const graces = new WeakMap<TenantContext, Date>();
export const mfaGraceOf = (ctx: TenantContext): Date | null => graces.get(ctx) ?? null;

export async function assertMfaGate(s: SessionInfo, ctx: TenantContext): Promise<void> {
  if (s.mfaEnrolled) {
    if (!s.mfaVerifiedAt) throw new MfaRequired(403, "MFA_VERIFICATION_REQUIRED", "Confirm your second factor to continue (Security page).");
    return;
  }
  if (await mfaRequiredFor(ctx)) {
    const grace = await selfServeMfaGrace(ctx);
    if (grace) { graces.set(ctx, grace); return; }
    throw new MfaRequired(403, "MFA_ENROLLMENT_REQUIRED", "Your role requires multi-factor authentication. Set it up on the Security page to continue.");
  }
}

/** Step-up for a sensitive action: the session must have re-authenticated in the last 10 minutes. */
export function assertRecentAuth(s: SessionInfo): void {
  if (!freshlyAuthenticated(s)) throw new RequestRefused(403, "REAUTHENTICATION_REQUIRED", "Confirm it is you before this change (re-enter your code or password).");
}
