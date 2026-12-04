import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { deleteMerchant } from "../merchant-deletion";
import type { UploadStorage } from "../storage";
import { emailSender, type EmailSender } from "../email";
import { resendFromEnv } from "../email/resend";
import {
  DELETE_AFTER_DAYS, MIN_NOTICE_DAYS, WARN_AFTER_DAYS, deletionDue, longDate, warningText,
} from "@/lib/clearline/self-serve/limits";

/**
 * v1/self-serve part B: the daily INACTIVITY CLEAN-UP of self-serve organisations, run by the schema owner (the same
 * login and the same daily process as the retention job: `npm run jobs:retention`, or `npm run control:admin --
 * self-serve-cleanup [--dry-run] [--as-of <ISO time>]`). It reads ONLY organisations with a self_serve_orgs row: an
 * invited, console-created or sample organisation is never read, warned, marked or erased. One pass:
 *
 *  1. WARN: an organisation nobody has signed in to for 30 days (last_active_at), not suspended, not deleted, not yet
 *     warned: inactivity_warned_at is set, an audit event is written, and, when this deployment sends email
 *     (CLEARLINE_EMAIL_SENDER=outbox or Resend), each Admin gets one email. Members see a banner on their next visit,
 *     and that visit (any member's activity) clears the warning (self_serve_touch, drizzle/0102).
 *  2. MARK DELETED: a warned organisation whose deletion date has come (45 days after the last sign-in, and never sooner
 *     than 15 days after the warning) and is not suspended: deleted_at, deleted_reason 'inactive' (deleted_by null:
 *     the clean-up), its memberships end and pending invitations are revoked, an audit event is written. Each update
 *     re-checks its condition in SQL, so a sign-in between the read and the write wins.
 *  3. ERASE: every organisation marked deleted (by step 2 or by a platform operator) whose data was not erased yet: the
 *     merchant deletion of src/server/merchant-deletion.ts (every org-scoped row, the files, the people who belonged
 *     only to it; audit events and approvals kept in minimal form under a merchant_deletions receipt), keeping a
 *     tombstone: the organisations row renamed "Deleted workspace", its self_serve_orgs row (deleted_at, deleted_by,
 *     deleted_reason), the owner's user row with nothing personal left, a self_serve_erasures row (the receipt and the
 *     counts) and a final audit event in its log. The organisation can never be used again (no member, every write and
 *     every new membership or invitation refused).
 *
 * A SUSPENDED organisation is never warned or deleted for inactivity (a platform operator suspended it on purpose and
 * decides); unsuspending restarts its clock. Idempotent: a second pass the same day changes nothing. `dryRun` changes
 * nothing and reports what a pass would do. `now` is explicit (tests and --as-of).
 */

export interface CleanupOptions { now: Date; dryRun?: boolean; storage?: UploadStorage; sender?: EmailSender | null; origin?: string }
export interface CleanupResult {
  dryRun: boolean;
  warned: number; emailed: number; emailsSkipped: number; markedDeleted: number; erased: number; suspendedSkipped: number;
  /** Per organisation acted on: a digest of its id (never the id or a name in logs) and what was done. */
  actions: { orgIdSha256: string; action: "warned" | "marked_deleted" | "erased" }[];
  residue: Record<string, number>;
}

const DAY = 86_400_000;
const digest = (id: string) => createHash("sha256").update(id).digest("hex");

interface Row { org_id: string; slug: string; name: string; owner_user_id: string; last_active_at: Date; inactivity_warned_at: Date | null; suspended_at: Date | null; deleted_at: Date | null; erased: boolean }

/** The sender for the warning emails: only when this deployment sends email (null otherwise: nothing is sent). */
export function cleanupSender(db: Db): EmailSender | null {
  return process.env.CLEARLINE_EMAIL_SENDER === "outbox" || resendFromEnv() ? emailSender({ tx: db }) : null;
}

async function audit(db: Pick<Db, "execute">, org: string, action: string, summary: string, details: Record<string, unknown>, at: Date) {
  await db.execute(sql`insert into audit_events (org_id, source, actor_user_id, action, entity_type, entity_id, summary, at, details)
    values (${org}, 'server', null, ${action}, 'organization', ${org}, ${summary}, ${at}, ${JSON.stringify(details)}::jsonb)`);
}

export async function runSelfServeCleanup(db: Db, o: CleanupOptions): Promise<CleanupResult> {
  const now = o.now, dryRun = o.dryRun ?? false;
  const out: CleanupResult = { dryRun, warned: 0, emailed: 0, emailsSkipped: 0, markedDeleted: 0, erased: 0, suspendedSkipped: 0, actions: [], residue: {} };
  const rows = (await db.execute(sql`select s.org_id, o.slug, o.name, s.owner_user_id, s.last_active_at, s.inactivity_warned_at, s.suspended_at, s.deleted_at,
      exists (select 1 from self_serve_erasures e where e.org_id = s.org_id) as erased
    from self_serve_orgs s join organizations o on o.id = s.org_id order by s.created_at, s.org_id`)).rows
    .map((r) => ({ ...r, last_active_at: new Date(r.last_active_at as string), inactivity_warned_at: r.inactivity_warned_at ? new Date(r.inactivity_warned_at as string) : null,
      suspended_at: r.suspended_at ? new Date(r.suspended_at as string) : null, deleted_at: r.deleted_at ? new Date(r.deleted_at as string) : null }) as unknown as Row);
  const warnBefore = new Date(now.getTime() - WARN_AFTER_DAYS * DAY);
  const sender = o.sender === undefined ? cleanupSender(db) : o.sender;
  const toErase: Row[] = rows.filter((r) => r.deleted_at && !r.erased);

  for (const r of rows) {
    if (r.deleted_at) continue;
    const due = deletionDue(r.last_active_at, r.inactivity_warned_at);
    if (r.suspended_at) {
      if (r.last_active_at <= warnBefore) out.suspendedSkipped++;
      continue;
    }
    if (!r.inactivity_warned_at && r.last_active_at <= warnBefore) {
      if (dryRun) { out.warned++; out.actions.push({ orgIdSha256: digest(r.org_id), action: "warned" }); continue; }
      const done = await db.transaction(async (tx) => {
        const u = await tx.execute(sql`update self_serve_orgs set inactivity_warned_at = ${now} where org_id = ${r.org_id} and inactivity_warned_at is null
          and deleted_at is null and suspended_at is null and last_active_at <= ${warnBefore} returning last_active_at`);
        if (!u.rowCount) return null;
        const last = new Date(u.rows[0].last_active_at as string), when = deletionDue(last, now);
        await audit(tx, r.org_id, "self_serve_inactivity_warned", `Inactivity warning: nobody has signed in for ${WARN_AFTER_DAYS} days; the workspace will be deleted on ${longDate(when)} unless someone signs in`,
          { lastActiveAt: last.toISOString(), deletionDue: when.toISOString() }, now);
        return when;
      });
      if (!done) continue;
      out.warned++;
      out.actions.push({ orgIdSha256: digest(r.org_id), action: "warned" });
      const admins = (await db.execute(sql`select u.email from organization_memberships m join users u on u.id = m.user_id
        where m.org_id = ${r.org_id} and m.role = 'admin' and m.revoked_at is null and u.email not like '%.invalid' order by u.email`)).rows.map((x) => String(x.email));
      if (!sender) { out.emailsSkipped += admins.length; continue; }
      const origin = o.origin ?? process.env.CLEARLINE_ORIGIN ?? "";
      for (const to of admins) {
        try {
          await sender.send({ to, kind: "self_serve_inactivity", subject: `Your Clearline workspace ${r.name} will be deleted on ${longDate(done)}`,
            text: `${warningText(done)}\n\nWorkspace: ${r.name}\n${origin ? `Sign in: ${origin}/control/sign-in\n` : ""}\nYou receive this email once, because you are an Admin of this workspace.` });
          out.emailed++;
        } catch { out.emailsSkipped++; }
      }
      continue;
    }
    if (r.inactivity_warned_at && now.getTime() >= due.getTime()) {
      if (dryRun) { out.markedDeleted++; out.actions.push({ orgIdSha256: digest(r.org_id), action: "marked_deleted" }); toErase.push(r); continue; }
      const marked = await db.transaction(async (tx) => {
        const u = await tx.execute(sql`update self_serve_orgs set deleted_at = ${now}, deleted_by = null, deleted_reason = 'inactive'
          where org_id = ${r.org_id} and deleted_at is null and suspended_at is null and inactivity_warned_at is not null
            and greatest(last_active_at + make_interval(days => ${DELETE_AFTER_DAYS}), inactivity_warned_at + make_interval(days => ${MIN_NOTICE_DAYS})) <= ${now}
          returning last_active_at, inactivity_warned_at`);
        if (!u.rowCount) return false;
        const m = (await tx.execute(sql`update organization_memberships set revoked_at = ${now} where org_id = ${r.org_id} and revoked_at is null`)).rowCount ?? 0;
        const i = (await tx.execute(sql`update org_invitations set status = 'revoked', closed_at = ${now} where org_id = ${r.org_id} and status = 'pending'`)).rowCount ?? 0;
        await audit(tx, r.org_id, "self_serve_deleted", `Workspace deleted for inactivity: nobody signed in for ${DELETE_AFTER_DAYS} days after the warning; ${m} membership(s) ended, ${i} invitation(s) revoked`,
          { reason: "inactive", lastActiveAt: new Date(u.rows[0].last_active_at as string).toISOString(), warnedAt: new Date(u.rows[0].inactivity_warned_at as string).toISOString(), membershipsEnded: m, invitationsRevoked: i }, now);
        return true;
      });
      if (!marked) continue;
      out.markedDeleted++;
      out.actions.push({ orgIdSha256: digest(r.org_id), action: "marked_deleted" });
      toErase.push(r);
    }
  }

  for (const r of toErase) {
    if (dryRun) { out.erased++; out.actions.push({ orgIdSha256: digest(r.org_id), action: "erased" }); continue; }
    // re-read: another pass may have erased it meanwhile (the deletion itself holds an advisory lock per organisation)
    const [s] = (await db.execute(sql`select s.deleted_at, s.deleted_reason, s.deleted_by, o.slug, exists (select 1 from self_serve_erasures e where e.org_id = s.org_id) as erased
      from self_serve_orgs s join organizations o on o.id = s.org_id where s.org_id = ${r.org_id}`)).rows;
    if (!s || !s.deleted_at || s.erased) continue;
    const slug = String(s.slug);
    const res = await deleteMerchant(db, slug, slug, {
      now, ...(o.storage ? { storage: o.storage } : {}),
      tombstone: {
        keepTables: ["self_serve_orgs"],
        keepUserIds: [r.owner_user_id],
        within: async (tx, d) => {
          const counts = { ...d.tables, users: d.users, retained: d.retained };
          await tx.execute(sql`insert into self_serve_erasures (org_id, deletion_id, erased_at, counts) values (${r.org_id}, ${d.deletionId}, ${now}, ${JSON.stringify(counts)}::jsonb)`);
          await audit(tx, r.org_id, "self_serve_erased", `Workspace data erased (deleted ${s.deleted_reason === "operator" ? "by a platform operator" : "for inactivity"}); receipt ${d.deletionId}`,
            { reason: s.deleted_reason, deletedBy: s.deleted_by ?? null, deletedAt: new Date(s.deleted_at as string).toISOString(), deletionId: d.deletionId, counts }, now);
          return { self_serve_erasures: 1, audit_events: 1 };
        },
      },
    });
    out.erased++;
    out.actions.push({ orgIdSha256: digest(r.org_id), action: "erased" });
    for (const [k, n] of Object.entries(res.residue)) out.residue[k] = (out.residue[k] ?? 0) + n;
  }
  return out;
}
