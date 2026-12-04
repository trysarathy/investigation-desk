import "server-only";
import { sql } from "drizzle-orm";
import { database } from "../db/client";
import { RequestRefused } from "../errors";
import { log } from "../ops/log";
import { assertRuntimeRole, withTenant, type TenantContext } from "../tenant";
import {
  contactLine, deletionDue, limitMessage, suspendedMessage, deletedMessage, workspaceRefusalOf, type LimitKind,
} from "@/lib/clearline/self-serve/limits";

/**
 * v1/self-serve part B: what a SELF-SERVE organisation's members see of its limits, suspension and inactivity, and the
 * activity that keeps it. Everything here acts only for an organisation with a self_serve_orgs row (drizzle/0100);
 * for any other organisation every function answers "nothing" (null, no refusal) and nothing changes.
 *
 * The database is the authority (drizzle/0102: limit triggers, the suspended/deleted write guard); the checks here only
 * refuse earlier with the same plain message, before a file is parsed or an invitation is created.
 */

/** How to reach Clearline in a refusal (CLEARLINE_SUPPORT_EMAIL when set). */
export const supportContact = () => contactLine(process.env.CLEARLINE_SUPPORT_EMAIL);

/** The database's self-serve refusal inside any error (a Drizzle query error carries it as its cause), as a request refusal. */
export function workspaceRefusal(e: unknown): RequestRefused | null {
  const err = e as { message?: string; cause?: { message?: string } } | null;
  const w = workspaceRefusalOf(err?.cause?.message, supportContact()) ?? workspaceRefusalOf(err?.message, supportContact());
  return w ? new RequestRefused(w.status, w.code, w.message) : null;
}

export interface SelfServeWorkspace {
  limits: { uploadBytes: number; paymentRows: number; members: number };
  usage: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number };
  lastActiveAt: Date; inactivityWarnedAt: Date | null; suspendedAt: Date | null; deletedAt: Date | null;
  /** When the workspace would be deleted for inactivity (45 days after the last sign-in; at least 15 days after a warning). */
  deletionDue: Date;
}

const date = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string));
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: Record<string, unknown>[] }> };

/** The organisation's own limits, usage and status, or null when it is not self-serve. Any active member. */
export async function selfServeWorkspace(ctx: Pick<TenantContext, "userId" | "orgId">): Promise<SelfServeWorkspace | null> {
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => selfServeWorkspaceIn(tx), { read: true });
}

/** The same, inside the caller's tenant transaction (its organisation and user are already set). */
export async function selfServeWorkspaceIn(tx: Exec): Promise<SelfServeWorkspace | null> {
  const r = (await tx.execute(sql`select * from self_serve_my_workspace()`)).rows[0];
  if (!r) return null;
  const lastActiveAt = new Date(r.last_active_at as string), warned = date(r.inactivity_warned_at);
  return {
    limits: { uploadBytes: Number(r.max_upload_bytes), paymentRows: Number(r.max_payment_rows), members: Number(r.max_members) },
    usage: { uploadBytes: Number(r.upload_bytes), paymentRows: Number(r.payment_rows), members: Number(r.members), pendingInvitations: Number(r.pending_invitations) },
    lastActiveAt, inactivityWarnedAt: warned, suspendedAt: date(r.suspended_at), deletedAt: date(r.deleted_at), deletionDue: deletionDue(lastActiveAt, warned),
  };
}

/** Refuse a write that the database would refuse anyway (suspended or deleted), with the same message. */
function assertWritable(w: SelfServeWorkspace) {
  if (w.deletedAt) throw new RequestRefused(403, "WORKSPACE_DELETED", deletedMessage);
  if (w.suspendedAt) throw new RequestRefused(403, "WORKSPACE_SUSPENDED", suspendedMessage(supportContact()));
}
const full = (kind: LimitKind, limit: number) => new RequestRefused(409, "WORKSPACE_LIMIT_REACHED", limitMessage(kind, limit, supportContact()));

/** Before storing a file of `bytes` bytes, inside the upload's own transaction (so a replay is answered before it). */
export async function assertUploadRoom(tx: Exec, bytes: number): Promise<void> {
  const w = await selfServeWorkspaceIn(tx);
  if (!w) return;
  assertWritable(w);
  if (w.usage.uploadBytes + bytes > w.limits.uploadBytes) throw full("uploads", w.limits.uploadBytes);
}
/** Before importing payment rows, inside the import's transaction (the database checks the exact count as rows are written). */
export async function assertPaymentRowsRoom(tx: Exec): Promise<void> {
  const w = await selfServeWorkspaceIn(tx);
  if (!w) return;
  assertWritable(w);
  if (w.usage.paymentRows >= w.limits.paymentRows) throw full("payment_rows", w.limits.paymentRows);
}
/** Before inviting one more person. */
export async function assertMemberRoom(ctx: TenantContext): Promise<void> {
  const w = await selfServeWorkspace(ctx);
  if (!w) return;
  assertWritable(w);
  if (w.usage.members + w.usage.pendingInvitations + 1 > w.limits.members) throw full("members", w.limits.members);
}

// ---------------------------------------------------------------------------------------------------------- activity

const HOUR = 3_600_000;
const touched = new Map<string, number>();
export interface ActivityNote { clearedWarning: { warnedAt: Date; due: Date } | null }
const notes = new WeakMap<object, ActivityNote>();

/** Tests only: forget the in-process throttle. */
export function resetActivityThrottleForTests() { touched.clear(); }

/**
 * A member used their selected organisation (a page or an API request with a session): record it as the organisation's
 * last activity, at most once an hour per organisation and process (and once more in the database, which also keeps one
 * row per UTC day). Activity clears an inactivity warning; the visit that cleared one is remembered for this request
 * (`activityNote`). Never blocks or fails the request: an error is logged and the next request tries again.
 */
export async function noteActivity(ctx: TenantContext, now = Date.now()): Promise<void> {
  const prev = touched.get(ctx.orgId);
  if (prev !== undefined && now - prev < HOUR && new Date(prev).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10)) return;
  if (touched.size > 10_000) touched.clear();
  touched.set(ctx.orgId, now);
  try {
    await assertRuntimeRole();
    const r = await database().transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${ctx.userId}, true), set_config('app.org_id', ${ctx.orgId}, true)`);
      return (await tx.execute(sql`select * from self_serve_touch()`)).rows[0];
    });
    if (r?.cleared_warning_at) {
      const warnedAt = new Date(r.cleared_warning_at as string);
      notes.set(ctx, { clearedWarning: { warnedAt, due: deletionDue(new Date(r.cleared_last_active_at as string), warnedAt) } });
    }
  } catch (e) {
    touched.delete(ctx.orgId);
    log.error("self_serve_touch_failed", e);
  }
}

/** What this request's activity did (the visit that cleared an inactivity warning), if anything. */
export const activityNote = (ctx: TenantContext): ActivityNote | null => notes.get(ctx) ?? null;

export interface WorkspaceNotice {
  /** The organisation is suspended (members can read; every change is refused). */
  suspended: boolean;
  /** An inactivity warning still stands (the member's activity has not cleared it, e.g. the touch failed). */
  warnedDue: Date | null;
  /** This visit cleared an inactivity warning: when the workspace would have been deleted. */
  clearedDue: Date | null;
}
/** What the workspace shell tells a member of a self-serve organisation; null for every other organisation. */
export async function workspaceNotice(ctx: TenantContext): Promise<WorkspaceNotice | null> {
  const note = activityNote(ctx);
  let w: SelfServeWorkspace | null;
  try { w = await selfServeWorkspace(ctx); } catch (e) { log.error("self_serve_workspace_failed", e); return null; }
  if (!w) return null;
  return { suspended: !!w.suspendedAt, warnedDue: w.inactivityWarnedAt ? w.deletionDue : null, clearedDue: note?.clearedWarning?.due ?? null };
}
