import "server-only";
import { z } from "zod";
import { withProvisioning } from "../db/provisioning";
import { AccessDenied, type Principal } from "../tenant";
import { requirePlatformOperator } from "../onboarding/platform";
import { DEFAULT_LIMITS, MAX_LIMITS, MB, deletionDue, statusOf, type SelfServeStatus } from "@/lib/clearline/self-serve/limits";

/**
 * v1/self-serve part B: the platform console's SIGN-UPS section (/control/platform). Platform operators only (the
 * console's own rule: CLEARLINE_PLATFORM_CONSOLE=1 and a platform_operators row; anyone else gets not-found), and every
 * read and write goes through the prov_selfserve_* functions (drizzle/0102), which check the operator again and audit
 * every change in the organisation's own log. The operator sees each self-serve organisation's name, owner email,
 * country, dates, usage and status; never its data.
 *
 * The section is shown when self sign-up is on (CLEARLINE_SELF_SIGNUP=1) or when any self-serve organisation exists
 * (sign-up was on once): with the flag unset and no self-serve organisation the console looks exactly as before.
 */
export const selfSignupEnabled = () => process.env.CLEARLINE_SELF_SIGNUP === "1";

export interface SelfServeOrgRow {
  orgId: string; name: string; slug: string; ownerEmail: string | null; country: string; baseCurrency: string;
  createdAt: string; lastActiveAt: string; inactivityWarnedAt: string | null; suspendedAt: string | null; deletedAt: string | null;
  deletedReason: "inactive" | "operator" | null; erasedAt: string | null; deletionDue: string;
  limits: { uploadBytes: number; paymentRows: number; members: number };
  usage: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number };
  status: SelfServeStatus;
}

const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export async function selfServeOrgs(p: Principal): Promise<SelfServeOrgRow[]> {
  await requirePlatformOperator(p);
  const rows = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_selfserve_orgs", []));
  return rows.map((r) => {
    const lastActiveAt = new Date(r.last_active_at as string), warned = r.inactivity_warned_at ? new Date(r.inactivity_warned_at as string) : null;
    const deletedAt = r.deleted_at ? new Date(r.deleted_at as string) : null, suspendedAt = r.suspended_at ? new Date(r.suspended_at as string) : null;
    return {
      orgId: String(r.org_id), name: String(r.name), slug: String(r.slug), ownerEmail: r.owner_email === null ? null : String(r.owner_email),
      country: String(r.country), baseCurrency: String(r.base_currency), createdAt: iso(r.created_at)!, lastActiveAt: lastActiveAt.toISOString(),
      inactivityWarnedAt: warned?.toISOString() ?? null, suspendedAt: suspendedAt?.toISOString() ?? null, deletedAt: deletedAt?.toISOString() ?? null,
      deletedReason: (r.deleted_reason ?? null) as SelfServeOrgRow["deletedReason"], erasedAt: iso(r.erased_at), deletionDue: deletionDue(lastActiveAt, warned).toISOString(),
      limits: { uploadBytes: Number(r.max_upload_bytes), paymentRows: Number(r.max_payment_rows), members: Number(r.max_members) },
      usage: { uploadBytes: Number(r.upload_bytes), paymentRows: Number(r.payment_rows), members: Number(r.members), pendingInvitations: Number(r.pending_invitations) },
      status: statusOf({ deletedAt, suspendedAt, inactivityWarnedAt: warned }),
    };
  });
}

export interface DailyCount { day: string; signups: number; active: number }
/** Sign-ups and active workspaces (any member signed in that UTC day) per day, newest first. */
export async function selfServeDaily(p: Principal, days = 30): Promise<DailyCount[]> {
  await requirePlatformOperator(p);
  const rows = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_selfserve_daily", [days]));
  return rows.map((r) => ({ day: typeof r.day === "string" ? r.day.slice(0, 10) : new Date(r.day as string).toISOString().slice(0, 10), signups: Number(r.signups), active: Number(r.active) }));
}

/** Whether the console shows the Sign-ups section: self sign-up on, or any self-serve organisation exists. */
export async function signupsSectionShown(p: Principal): Promise<{ shown: boolean; orgs: SelfServeOrgRow[] }> {
  const orgs = await selfServeOrgs(p);
  return { shown: selfSignupEnabled() || orgs.length > 0, orgs };
}

/** Ids of self-serve organisations that were deleted (left out of the console's other lists and pickers). */
export async function deletedSelfServeOrgIds(p: Principal): Promise<Set<string>> {
  return new Set((await selfServeOrgs(p)).filter((o) => o.deletedAt).map((o) => o.orgId));
}

const Org = z.uuid();
export const SetLimitsInput = z.object({
  orgId: Org,
  /** Whole megabytes. */
  uploadMb: z.coerce.number().int().min(DEFAULT_LIMITS.uploadBytes / MB).max(MAX_LIMITS.uploadBytes / MB),
  paymentRows: z.coerce.number().int().min(DEFAULT_LIMITS.paymentRows).max(MAX_LIMITS.paymentRows),
  members: z.coerce.number().int().min(DEFAULT_LIMITS.members).max(MAX_LIMITS.members),
}).strict();
export async function setSelfServeLimits(p: Principal, input: z.input<typeof SetLimitsInput>) {
  const v = SetLimitsInput.parse(input);
  await requirePlatformOperator(p);
  await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_selfserve_set_limits", [v.orgId, v.uploadMb * MB, v.paymentRows, v.members]));
  return { orgId: v.orgId, status: "limits_set" as const };
}

export const SetSuspendedInput = z.object({ orgId: Org, suspended: z.enum(["true", "false"]).transform((x) => x === "true") }).strict();
export async function setSelfServeSuspended(p: Principal, input: z.input<typeof SetSuspendedInput>) {
  const v = SetSuspendedInput.parse(input);
  await requirePlatformOperator(p);
  await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_selfserve_set_suspended", [v.orgId, v.suspended]));
  return { orgId: v.orgId, status: v.suspended ? ("suspended" as const) : ("active" as const) };
}

export const DeleteInput = z.object({ orgId: Org, confirmName: z.string().max(300) }).strict();
/**
 * Delete a self-serve organisation: the typed name must match exactly (checked here and in the database). From now on
 * nobody can use it; its data is erased by the next run of the owner's clean-up (npm run jobs:retention, daily).
 */
export async function deleteSelfServeOrg(p: Principal, input: z.input<typeof DeleteInput>) {
  const v = DeleteInput.parse(input);
  const org = (await selfServeOrgs(p)).find((o) => o.orgId === v.orgId);
  if (!org) throw new AccessDenied(404, "Not found.");
  await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_selfserve_delete", [v.orgId, v.confirmName]));
  return { orgId: v.orgId, status: "deleted" as const };
}
