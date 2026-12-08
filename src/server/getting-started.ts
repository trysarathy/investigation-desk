import "server-only";
import { sql } from "drizzle-orm";
import { type TenantContext, withTenant } from "./tenant";

/**
 * Pilot onboarding: the facts behind the "How to get started" checklist, read as the signed-in member under row-level
 * security. Each fact is read on its own; one the member's role may not read comes back null ("not known"), never 0,
 * so the checklist never claims a step is undone because a Viewer cannot see it.
 */
export interface StartFacts {
  entities: number | null;
  /** Active members who can prepare (Finance or Payment Operations), plus pending invitations to those roles. */
  preparers: number | null;
  /** Active Approvers, plus pending invitations to that role. */
  approvers: number | null;
  /** Uploads brought into reconciliation, by kind. */
  orderFiles: number | null;
  providerFiles: number | null;
  /** Finished reconciliation runs. */
  runs: number | null;
  /** Approve or reject decisions recorded by anyone in the organisation. */
  decisions: number | null;
}

async function one(ctx: TenantContext, q: ReturnType<typeof sql>): Promise<number | null> {
  try {
    return await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
      const r = await tx.execute(q);
      const row = (r as unknown as { rows: { n: number | string | null }[] }).rows[0];
      return row?.n == null ? 0 : Number(row.n);
    }, { read: true });
  } catch {
    return null;
  }
}

export async function gettingStartedFacts(ctx: TenantContext): Promise<StartFacts> {
  const org = ctx.orgId;
  const members = (roles: string[]) => sql`select (
      (select count(*) from organization_memberships m where m.org_id = ${org} and m.revoked_at is null and m.role in (${sql.join(roles.map((r) => sql`${r}`), sql`, `)}))
    + (select count(*) from org_invitations i where i.org_id = ${org} and i.status = 'pending' and i.expires_at > now() and i.role in (${sql.join(roles.map((r) => sql`${r}`), sql`, `)}))
    )::int as n`;
  const files = (type: string) => sql`select count(*)::int as n from uploads where org_id = ${org} and file_type = ${type} and status = 'normalised' and deleted_at is null`;
  const [entities, preparers, approvers, orderFiles, providerFiles, runs, decisions] = await Promise.all([
    one(ctx, sql`select count(*)::int as n from merchant_entities where org_id = ${org}`),
    one(ctx, members(["finance", "payment_ops"])),
    one(ctx, members(["approver"])),
    one(ctx, files("orders_invoices")),
    one(ctx, sql`select count(*)::int as n from uploads where org_id = ${org} and file_type in ('provider_export', 'settlement_report') and status = 'normalised' and deleted_at is null`),
    one(ctx, sql`select count(*)::int as n from reconciliation_runs where org_id = ${org} and finished_at is not null and status <> 'failed'`),
    one(ctx, sql`select count(*)::int as n from approval_decisions where org_id = ${org}`),
  ]);
  return { entities, preparers, approvers, orderFiles, providerFiles, runs, decisions };
}

export type StepState = "done" | "next" | "todo" | "unknown";
export interface StartStep { key: string; title: string; who: string; state: StepState }

/** The checklist, in order: the first step not done is "next"; a step whose fact is unknown says so. */
export function gettingStartedSteps(f: StartFacts, mfaPending: boolean): StartStep[] {
  const done = (n: number | null, min = 1): boolean | null => (n == null ? null : n >= min);
  const raw: { key: string; title: string; who: string; ok: boolean | null }[] = [
    { key: "entity", title: "Create your entity", who: "Admin", ok: done(f.entities) },
    { key: "team", title: "Invite a Finance person and an Approver", who: "Admin", ok: f.preparers == null || f.approvers == null ? null : f.preparers > 0 && f.approvers > 0 },
    { key: "mfa", title: "Set up two-factor sign-in", who: "Admins and Approvers", ok: !mfaPending },
    { key: "files", title: "Upload your orders and a provider export", who: "Finance", ok: f.orderFiles == null || f.providerFiles == null ? null : f.orderFiles > 0 && f.providerFiles > 0 },
    { key: "run", title: "Run reconciliation", who: "Finance", ok: done(f.runs) },
    { key: "approve", title: "Review exceptions and approve", who: "Approver", ok: done(f.decisions) },
  ];
  let nextGiven = false;
  return raw.map((s) => {
    if (s.ok === true) return { key: s.key, title: s.title, who: s.who, state: "done" as const };
    if (s.ok === null) return { key: s.key, title: s.title, who: s.who, state: "unknown" as const };
    const state: StepState = nextGiven ? "todo" : "next";
    nextGiven = true;
    return { key: s.key, title: s.title, who: s.who, state };
  });
}
