/**
 * v1/self-serve part B: the limits, inactivity rules and the wording shared by the server, the pages and the tests
 * (pure: no I/O). The database enforces the limits (drizzle/0102); these functions only explain them.
 *
 * "Payment rows" are the rows a workspace brings in that describe a payment, an order or a settlement, whichever path
 * wrote them (file upload, provider API pull, scheduled pickup, ledger connection): orders and invoices, provider
 * payment records, settlement lines (both shapes), bank statement lines and accounting-ledger invoices. Not counted:
 * chain transfers (read by Clearline), reconciliation results, notes, the audit log.
 */

export const DEFAULT_LIMITS = { uploadBytes: 52_428_800, paymentRows: 20_000, members: 5 } as const;
/** The ceilings a platform operator may set (the database checks the same numbers). */
export const MAX_LIMITS = { uploadBytes: 107_374_182_400, paymentRows: 100_000_000, members: 10_000 } as const;

/** Days without any member's sign-in before the warning, and before deletion. */
export const WARN_AFTER_DAYS = 30;
export const DELETE_AFTER_DAYS = 45;
/** A workspace is never deleted sooner than this many days after its warning (when the job ran late). */
export const MIN_NOTICE_DAYS = 15;

const DAY = 86_400_000;

export type LimitKind = "uploads" | "payment_rows" | "members";

export const MB = 1_048_576;
/** Bytes as megabytes for people: "50 MB", "12.3 MB", "0.4 MB". */
export function megabytes(bytes: number): string {
  const mb = bytes / MB;
  const v = mb >= 100 || Number.isInteger(mb) ? Math.round(mb).toLocaleString("en-GB") : mb.toLocaleString("en-GB", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return `${v} MB`;
}
export const count = (n: number) => n.toLocaleString("en-GB");

/** How to ask Clearline (CLEARLINE_SUPPORT_EMAIL when set). */
export function contactLine(supportEmail: string | undefined): string {
  return supportEmail && /^[^\s@]+@[^\s@]+$/.test(supportEmail) ? supportEmail : "reply to any Clearline email or write to us through clearlineconnect.org";
}

export function limitMessage(kind: LimitKind, limit: number, contact: string): string {
  switch (kind) {
    case "uploads": return `This workspace has reached its limit of ${megabytes(limit)} of uploads, so nothing was stored. Delete files you no longer need, or ask Clearline to raise it: ${contact}.`;
    // B-14: said the same way whether the workspace is already full or this file would take it past the limit (the
    // database refuses the whole bring-in either way)
    case "payment_rows": return `This workspace's limit is ${count(limit)} payment rows and bringing these rows in would go past it, so nothing was imported. Contact us to raise it: ${contact}.`;
    case "members": return `This workspace has reached its limit of ${count(limit)} members (people with access plus pending invitations). Ask Clearline to raise it: ${contact}.`;
  }
}

export const suspendedMessage = (contact: string) =>
  `This workspace is suspended, so nothing can be changed. You can still sign in and read your data. To ask why or to have it restored, contact Clearline: ${contact}.`;
export const deletedMessage = "This workspace was deleted and can no longer be used.";

export interface WorkspaceRefusal { status: 403 | 409; code: "WORKSPACE_LIMIT_REACHED" | "WORKSPACE_SUSPENDED" | "WORKSPACE_DELETED"; message: string; kind?: LimitKind }

/** The database's refusal (drizzle/0102: "workspace limit: <kind> <limit>", "workspace suspended", "workspace deleted"), or null. */
export function workspaceRefusalOf(dbMessage: string | undefined, contact: string): WorkspaceRefusal | null {
  if (!dbMessage) return null;
  const m = /^workspace limit: (uploads|payment_rows|members) (\d+)$/.exec(dbMessage);
  if (m) return { status: 409, code: "WORKSPACE_LIMIT_REACHED", kind: m[1] as LimitKind, message: limitMessage(m[1] as LimitKind, Number(m[2]), contact) };
  if (dbMessage === "workspace suspended") return { status: 403, code: "WORKSPACE_SUSPENDED", message: suspendedMessage(contact) };
  if (dbMessage === "workspace deleted") return { status: 403, code: "WORKSPACE_DELETED", message: deletedMessage };
  return null;
}

/**
 * When an inactive workspace is deleted: 45 days after the last sign-in, and never sooner than 15 days after the
 * warning went out (when the daily job ran late).
 */
export function deletionDue(lastActiveAt: Date, warnedAt: Date | null): Date {
  const byActivity = lastActiveAt.getTime() + DELETE_AFTER_DAYS * DAY;
  return new Date(warnedAt ? Math.max(byActivity, warnedAt.getTime() + MIN_NOTICE_DAYS * DAY) : byActivity);
}
/** Whether the daily job warns now (30 days without a sign-in, not warned yet). */
export const dueForWarning = (now: Date, lastActiveAt: Date, warnedAt: Date | null) => !warnedAt && now.getTime() - lastActiveAt.getTime() >= WARN_AFTER_DAYS * DAY;
/** Whether the daily job deletes now (warned, and the deletion date has come). */
export const dueForDeletion = (now: Date, lastActiveAt: Date, warnedAt: Date | null) => !!warnedAt && now.getTime() >= deletionDue(lastActiveAt, warnedAt).getTime();

/** "4 December 2026" (UTC). */
export const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The warning, as emailed to the Admins (and shown to a member before their visit counts). */
export const warningText = (due: Date) =>
  `This workspace will be deleted on ${longDate(due)} because nobody has signed in for ${WARN_AFTER_DAYS} days. Sign in or contact us to keep it.`;
/** What a member sees on the visit that cleared the warning (their sign-in kept the workspace). */
export const warningClearedText = (due: Date) =>
  `Nobody had signed in to this workspace for ${WARN_AFTER_DAYS} days, so it was going to be deleted on ${longDate(due)}. Your sign-in has kept it: it will not be deleted.`;

export interface Meter { kind: LimitKind; label: string; used: number; limit: number; usedText: string; limitText: string; percent: number; state: "ok" | "near" | "full" }
const meter = (kind: LimitKind, label: string, used: number, limit: number, fmt: (n: number) => string): Meter => {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return { kind, label, used, limit, usedText: fmt(used), limitText: fmt(limit), percent, state: used >= limit ? "full" : percent >= 80 ? "near" : "ok" };
};
/** The three meters of Settings and the operator's table. */
export function meters(u: { uploadBytes: number; paymentRows: number; members: number; pendingInvitations: number }, l: { uploadBytes: number; paymentRows: number; members: number }): Meter[] {
  return [
    meter("uploads", "Uploads", u.uploadBytes, l.uploadBytes, megabytes),
    meter("payment_rows", "Payment rows", u.paymentRows, l.paymentRows, count),
    meter("members", "Members (with pending invitations)", u.members + u.pendingInvitations, l.members, count),
  ];
}

export type SelfServeStatus = "active" | "warned" | "suspended" | "deleted";
export function statusOf(r: { deletedAt: Date | null; suspendedAt: Date | null; inactivityWarnedAt: Date | null }): SelfServeStatus {
  return r.deletedAt ? "deleted" : r.suspendedAt ? "suspended" : r.inactivityWarnedAt ? "warned" : "active";
}
export const STATUS_LABELS: Record<SelfServeStatus, string> = { active: "Active", warned: "Warned (inactive)", suspended: "Suspended", deleted: "Deleted" };
