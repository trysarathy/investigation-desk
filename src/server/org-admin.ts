import "server-only";
import { and, count, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "./db/schema";
import { can, isAppRole, ROLE_LABELS } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";
import { createHash } from "node:crypto";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { auditCsvRows, type AuditCsvEvent } from "./settings-view";
import { auditorAccessRows, type AuditorAccessRow, type AuditorGrantRecord } from "@/lib/clearline/merchant/auditor-access";

/**
 * rc7 phase 3b: the organisation Admin's page. An Admin (manage_members; no financial authority) sees the members and
 * their roles, can sign a member out everywhere (revoke their sessions), and reads the audit log page by page with ids
 * only (never summaries or details, which can quote what a person typed). Everything stays inside the organisation.
 */

function requireAdmin(ctx: TenantContext) {
  if (!can(ctx.role, "manage_members")) throw new AccessDenied(403, "Only an Admin manages members.");
}

export interface OrgUser { userId: string; name: string; email: string; role: string; roleLabel: string; revokedAt: string | null; activeSessions: number; you: boolean }

export async function listOrgUsers(ctx: TenantContext): Promise<OrgUser[]> {
  requireAdmin(ctx);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const ms = await tx.select({ userId: t.organizationMemberships.userId, name: t.users.name, email: t.users.email, role: t.organizationMemberships.role, revokedAt: t.organizationMemberships.revokedAt })
      .from(t.organizationMemberships).innerJoin(t.users, eq(t.users.id, t.organizationMemberships.userId)).where(eq(t.organizationMemberships.orgId, ctx.orgId)).orderBy(t.users.name);
    const ids = ms.map((m) => m.userId);
    const sessions = ids.length ? await tx.select({ userId: t.sessions.userId, n: count() }).from(t.sessions).where(and(inArray(t.sessions.userId, ids), gt(t.sessions.expiresAt, new Date()))).groupBy(t.sessions.userId) : [];
    return ms.map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role, roleLabel: isAppRole(m.role) ? ROLE_LABELS[m.role] : m.role, revokedAt: m.revokedAt?.toISOString() ?? null,
      activeSessions: Number(sessions.find((x) => x.userId === m.userId)?.n ?? 0), you: m.userId === ctx.userId }));
  }, { read: true });
}

/**
 * Sign a member of this organisation out everywhere: their sessions are deleted (they sign in again). Not your own
 * (use Sign out). A user who is not a member of this organisation is "not found". Audited with ids and a count.
 */
export async function revokeUserSessions(ctx: TenantContext, userId: string, idempotencyKey: string) {
  requireAdmin(ctx);
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!z.string().min(1).max(64).safeParse(userId).success) throw new AccessDenied(404, "Not found.");
  if (userId === ctx.userId) throw new RequestRefused(409, "OWN_SESSIONS", "Use Sign out for your own session.");
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "admin_revoke_sessions", userId }, async () => {
    const [m] = await tx.select({ userId: t.organizationMemberships.userId }).from(t.organizationMemberships)
      .where(and(eq(t.organizationMemberships.orgId, ctx.orgId), eq(t.organizationMemberships.userId, userId)));
    if (!m) throw new AccessDenied(404, "Not found.");
    const gone = await tx.delete(t.sessions).where(eq(t.sessions.userId, userId)).returning({ id: t.sessions.id });
    await serverAudit(tx, ctx, "member_sessions_revoked", "user", userId, `An Admin signed a member out everywhere (${gone.length} session(s))`, { userId, sessions: gone.length });
    return { status: 200, body: { userId, sessionsRevoked: gone.length } };
  }));
}

/**
 * Step 9: the organisation's Auditor access for the Evidence page (read only). Only an Admin with access to every
 * entity sees it: the database lets exactly that role read other people's grants (drizzle/0078 grant_read). Granting
 * and revoking stay on the provisioning path.
 */
export async function auditorAccess(ctx: TenantContext, now = new Date()): Promise<AuditorAccessRow[] | null> {
  const grants = await auditorGrantRecords(ctx);
  return grants ? auditorAccessRows(grants, now) : null;
}

/** The grant records behind `auditorAccess` (same rule: an unscoped Admin only, else null). Also read by the B255 CSV export. */
export async function auditorGrantRecords(ctx: TenantContext): Promise<AuditorGrantRecord[] | null> {
  if (!can(ctx.role, "manage_members") || ctx.entityScope !== null) return null;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const rows = await tx.select({ g: t.auditorGrants, name: t.users.name, email: t.users.email }).from(t.auditorGrants)
      .innerJoin(t.users, eq(t.users.id, t.auditorGrants.userId)).where(eq(t.auditorGrants.orgId, ctx.orgId));
    return rows.map(({ g, name, email }) => ({ grantId: g.id, name, email, periodStart: g.periodStart, periodEnd: g.periodEnd,
      expiresAt: g.expiresAt.toISOString(), revokedAt: g.revokedAt?.toISOString() ?? null, createdAt: g.createdAt.toISOString() }));
  }, { read: true });
}

/**
 * Step 9 (WOW 5): an Admin with access to every entity ends an Auditor's access now, from the Evidence page. The database
 * does the check and the change (drizzle/0113 app_revoke_auditor_grant: unscoped Admin of this organisation only; sets
 * revoked_at once, nothing else). A grant of another organisation, an unknown id and one already revoked are all
 * "not found". The Auditor sees nothing from its next request on (no active grant = the empty period, drizzle/0078).
 * Audited with the grant id only. Granting stays on the provisioning path.
 */
export async function revokeAuditorGrant(ctx: TenantContext, grantId: string, idempotencyKey: string) {
  if (!can(ctx.role, "manage_members") || ctx.entityScope !== null) throw new AccessDenied(403, "Only an Admin with access to every entity ends auditor access.");
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!z.string().uuid().safeParse(grantId).success) throw new AccessDenied(404, "Not found.");
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "admin_revoke_auditor_grant", grantId }, async () => {
    const r = await tx.execute(sql`select app_revoke_auditor_grant(${grantId}::uuid) as ok`);
    if ((r.rows[0] as { ok?: boolean } | undefined)?.ok !== true) throw new AccessDenied(404, "Not found.");
    await serverAudit(tx, ctx, "auditor_grant_revoked", "auditor_grant", grantId, "An Admin ended an auditor's access", { grantId });
    return { status: 200, body: { grantId, revoked: true } };
  }));
}

/** Step 9 (WOW 5): the people who are already Auditors of the organisation (active membership), for the grant form. */
export async function auditorMembers(ctx: TenantContext): Promise<{ userId: string; who: string }[] | null> {
  if (!can(ctx.role, "manage_members") || ctx.entityScope !== null) return null;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const rows = await tx.select({ userId: t.users.id, name: t.users.name, email: t.users.email }).from(t.organizationMemberships)
      .innerJoin(t.users, eq(t.users.id, t.organizationMemberships.userId))
      .where(and(eq(t.organizationMemberships.orgId, ctx.orgId), eq(t.organizationMemberships.role, "auditor"), isNull(t.organizationMemberships.revokedAt)));
    return rows.map((r) => ({ userId: r.userId, who: `${r.name} (${r.email})` })).sort((a, b) => a.who.localeCompare(b.who));
  }, { read: true });
}

export const GrantAuditorMonths = z.object({
  userId: z.string().min(1).max(200),
  from: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "From is a month (YYYY-MM)."),
  to: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "To is a month (YYYY-MM)."),
  days: z.coerce.number().int().min(1, "Access lasts 1 to 90 days.").max(90, "Access lasts 1 to 90 days."),
}).strict();

/** First and last day of the months from..to, or a plain sentence saying why not (at most twelve whole months). */
export function auditorPeriod(from: string, to: string): { start: string; end: string } | { error: string } {
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7)));
  if (months < 0) return { error: "The last month is before the first month." };
  if (months > 11) return { error: "An auditor gets at most twelve months at a time." };
  const end = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { start: `${from}-01`, end };
}

/**
 * Step 9 (WOW 5): an Admin with access to every entity gives a person who is ALREADY an Auditor of the organisation
 * access to more months, for 1 to 90 days, from the Evidence page. The database does the check and the insert
 * (drizzle/0115 app_grant_auditor_months: unscoped Admin only; the person must hold an active Auditor membership of
 * this organisation; the 0078 checks on months and expiry still hold). Someone who is not an Auditor yet is "not found"
 * (making a new Auditor stays with support). Audited with the grant id, months and expiry only.
 */
export async function grantAuditorMonths(ctx: TenantContext, input: z.input<typeof GrantAuditorMonths>, idempotencyKey: string, now = new Date()) {
  if (!can(ctx.role, "manage_members") || ctx.entityScope !== null) throw new AccessDenied(403, "Only an Admin with access to every entity gives auditor access.");
  const key = IdempotencyKey.parse(idempotencyKey);
  const parsed = GrantAuditorMonths.safeParse(input);
  if (!parsed.success) throw new RequestRefused(422, "invalid_grant", parsed.error.issues[0]?.message ?? "Check the months and the number of days.");
  const { userId, from, to, days } = parsed.data;
  const period = auditorPeriod(from, to);
  if ("error" in period) throw new RequestRefused(422, "invalid_grant", period.error);
  const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "admin_grant_auditor_months", userId, from, to, days }, async () => {
    let grantId: string;
    try {
      const r = await tx.execute(sql`select app_grant_auditor_months(${userId}, ${period.start}::date, ${period.end}::date, ${expiresAt}::timestamptz) as id`);
      grantId = String((r.rows[0] as { id: string }).id);
    } catch (e) {
      const err = e as Error & { cause?: Error };
      if (/not an auditor/.test(`${err.message} ${err.cause?.message ?? ""}`)) throw new AccessDenied(404, "Not found.");
      throw e;
    }
    await serverAudit(tx, ctx, "auditor_granted", "auditor_grant", grantId, `An Admin gave auditor access for ${from}..${to}`, { grantId, from, to, expiresAt });
    return { status: 201, body: { grantId, from, to, expiresAt } };
  }));
}

export const AuditPage = z.object({ before: z.number().int().positive().optional(), pageSize: z.number().int().min(1).max(200).default(50) }).strict();

/** One page of the organisation's audit log, newest first: ids, actions and times only. */
export async function auditLogPage(ctx: TenantContext, query: z.input<typeof AuditPage> = {}) {
  requireAdmin(ctx);
  const q = AuditPage.parse(query);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const rows = await tx.select({ seq: t.auditEvents.seq, at: t.auditEvents.at, actorUserId: t.auditEvents.actorUserId, source: t.auditEvents.source, action: t.auditEvents.action, entityType: t.auditEvents.entityType, entityId: t.auditEvents.entityId })
      .from(t.auditEvents).where(and(eq(t.auditEvents.orgId, ctx.orgId), ...(q.before ? [lt(t.auditEvents.seq, q.before)] : []))).orderBy(desc(t.auditEvents.seq)).limit(q.pageSize + 1);
    const page = rows.slice(0, q.pageSize);
    return {
      events: page.map((r) => ({ seq: Number(r.seq), at: r.at.toISOString(), actorUserId: r.actorUserId, source: r.source, action: r.action, entityType: r.entityType, entityId: r.entityId })),
      nextBefore: rows.length > q.pageSize ? Number(page.at(-1)!.seq) : null,
    };
  }, { read: true });
}

const AUDIT_CSV_BATCH = 5000;
/**
 * v4 M3b Settings > Audit log "Export CSV" (Admin only, like the screen): every event of the organisation, newest first,
 * with the same ids-only fields as the screen plus each entry's place in the hash chain (chain index, previous hash,
 * hash, algorithm), never summaries or details. The export is itself audited with the row count and the file's SHA-256.
 */
export async function auditLogCsv(ctx: TenantContext) {
  requireAdmin(ctx);
  const [events, users] = await Promise.all([
    withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
      const out: AuditCsvEvent[] = [];
      for (let before: number | null = null; ;) {
        const rows = await tx.select({ seq: t.auditEvents.seq, at: t.auditEvents.at, actorUserId: t.auditEvents.actorUserId, source: t.auditEvents.source, action: t.auditEvents.action,
          entityType: t.auditEvents.entityType, entityId: t.auditEvents.entityId, chainIndex: t.auditEvents.chainIndex, prevHash: t.auditEvents.prevHash, hash: t.auditEvents.hash, hashAlg: t.auditEvents.hashAlg })
          .from(t.auditEvents).where(and(eq(t.auditEvents.orgId, ctx.orgId), ...(before !== null ? [lt(t.auditEvents.seq, before)] : []))).orderBy(desc(t.auditEvents.seq)).limit(AUDIT_CSV_BATCH);
        for (const r of rows) out.push({ ...r, seq: Number(r.seq), at: r.at.toISOString(), chainIndex: r.chainIndex === null ? null : Number(r.chainIndex) });
        if (rows.length < AUDIT_CSV_BATCH) return out;
        before = Number(rows.at(-1)!.seq);
      }
    }, { read: true }),
    listOrgUsers(ctx),
  ]);
  const names = new Map(users.map((u) => [u.userId, u.name]));
  const body = auditCsvRows(events, names).map((r) => r.map((v) => draftCell(String(v))).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "audit_log_exported", "organization", ctx.orgId, `Audit log CSV: ${events.length} event(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", counts: { rows: events.length }, newestSeq: events[0]?.seq ?? null, sha256: digest }));
  return { body, sha256: digest, rows: events.length, fileName: `clearline-audit-log-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
