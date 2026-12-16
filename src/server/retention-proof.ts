import "server-only";
import { sql } from "drizzle-orm";
import { can } from "./authz";
import { AccessDenied, type TenantContext, withTenant } from "./tenant";

/**
 * feat/retention-cron: the deletion proof on Settings ("Uploads and retention"), Admin only. The recent real retention
 * passes (when each finished and whether it succeeded: retention_runs_recent, drizzle/0108) with, for each, what it
 * deleted for THIS organisation (its upload_purged audit events at that pass's as-of time, under row-level security).
 * Times and counts only: no file name, no row content, nothing about another organisation.
 */
export interface RetentionRunProof { finishedAt: Date; status: "done" | "failed"; uploads: number; files: number; rows: number }
export interface RetentionProof { runs: RetentionRunProof[]; /** no successful pass in the last 48 hours */ overdue: boolean }

export const RETENTION_OVERDUE_HOURS = 48;
const when = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

export async function retentionProof(ctx: TenantContext, limit = 5, now: Date = new Date()): Promise<RetentionProof> {
  if (!can(ctx.role, "manage_retention")) throw new AccessDenied(403, "Not allowed.");
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const runs = (await tx.execute(sql`select finished_at, as_of, status from retention_runs_recent(${limit})`)).rows
      .map((r) => ({ finishedAt: when(r.finished_at), asOf: when(r.as_of), status: String(r.status) as "done" | "failed" }));
    const mine = new Map<number, { uploads: number; files: number; rows: number }>();
    if (runs.length) {
      const ats = sql.join(runs.map((r) => sql`${r.asOf.toISOString()}::timestamptz`), sql`, `);
      for (const r of (await tx.execute(sql`select at, count(*)::int as uploads, count(*) filter (where (details ->> 'fileRemoved')::boolean)::int as files,
          coalesce(sum((details ->> 'validationRows')::int), 0)::int as vrows
        from audit_events where org_id = ${ctx.orgId} and action = 'upload_purged' and at in (${ats}) group by at`)).rows) {
        mine.set(when(r.at).getTime(), { uploads: Number(r.uploads), files: Number(r.files), rows: Number(r.vrows) });
      }
    }
    const out = runs.map((r) => ({ finishedAt: r.finishedAt, status: r.status, ...(mine.get(r.asOf.getTime()) ?? { uploads: 0, files: 0, rows: 0 }) }));
    const lastDone = out.find((r) => r.status === "done");
    return { runs: out, overdue: !lastDone || now.getTime() - lastDone.finishedAt.getTime() > RETENTION_OVERDUE_HOURS * 3_600_000 };
  }, { read: true });
}
