import "server-only";
import { sql } from "drizzle-orm";
import { can, type AppRole, type Permission } from "./authz";
import { type TenantContext, withTenant } from "./tenant";

/**
 * Pilot onboarding: the facts behind the "How to get started" checklist, read as the signed-in member under row-level
 * security. Each fact is read on its own; one the member's role may not read comes back null ("not known"), never 0,
 * so the checklist never claims a step is undone because a Viewer cannot see it.
 */
export interface StartFacts {
  entities: number | null;
  /** Receiving wallets on the list (active ones). */
  wallets: number | null;
  /** Members who have joined and can prepare (Finance or Payment Operations). */
  preparers: number | null;
  /** Approvers who have joined. */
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
  // Members who have joined (accepted). Pending invitations live in org_invitations, which only the provisioning
  // login reads; the step is done once both people have accepted, which is what lets the work start.
  const members = (roles: string[]) => sql`select count(*)::int as n from organization_memberships m
    where m.org_id = ${org} and m.revoked_at is null and m.role in (${sql.join(roles.map((r) => sql`${r}`), sql`, `)})`;
  const files = (type: string) => sql`select count(*)::int as n from uploads where org_id = ${org} and file_type = ${type} and status = 'normalised' and deleted_at is null`;
  const [entities, wallets, preparers, approvers, orderFiles, providerFiles, runs, decisions] = await Promise.all([
    one(ctx, sql`select count(*)::int as n from merchant_entities where org_id = ${org}`),
    one(ctx, sql`select count(*)::int as n from entity_wallets where org_id = ${org} and status = 'active'`),
    one(ctx, members(["finance", "payment_ops"])),
    one(ctx, members(["approver"])),
    one(ctx, files("orders_invoices")),
    one(ctx, sql`select count(*)::int as n from uploads where org_id = ${org} and file_type in ('provider_export', 'settlement_report') and status = 'normalised' and deleted_at is null`),
    one(ctx, sql`select count(*)::int as n from reconciliation_runs where org_id = ${org} and finished_at is not null and status <> 'failed'`),
    one(ctx, sql`select count(*)::int as n from approval_decisions where org_id = ${org}`),
  ]);
  return { entities, wallets, preparers, approvers, orderFiles, providerFiles, runs, decisions };
}

export type StepState = "done" | "next" | "todo" | "unknown";
export type StepKey = "entity" | "wallets" | "team" | "mfa" | "invoices" | "run" | "review";
export interface StartStep { key: StepKey; title: string; who: string; state: StepState; /** This member's role may do the step. */ mine: boolean }

const STEPS: readonly { key: StepKey; title: string; who: string; needs: Permission | null }[] = [
  { key: "entity", title: "Add your company", who: "Admin", needs: "manage_members" },
  { key: "wallets", title: "Paste the wallets your customers pay into", who: "Admin", needs: "manage_members" },
  { key: "team", title: "Invite a Finance person and an Approver", who: "Admin", needs: "manage_members" },
  { key: "mfa", title: "Set up two-factor sign-in", who: "Admins and Approvers", needs: null },
  { key: "invoices", title: "Upload your invoices and your provider's export", who: "Finance", needs: "merchant_upload" },
  { key: "run", title: "Run reconciliation", who: "Finance", needs: "merchant_reconcile" },
  { key: "review", title: "Review matches and exceptions, then approve", who: "Finance, then an Approver", needs: "read" },
];

/**
 * The checklist, in order: the first step not done is "next"; a step whose fact is unknown says so. A wallet list is
 * not needed when a provider's report is already in: each order's deposit address came with it.
 */
export function gettingStartedSteps(f: StartFacts, mfaPending: boolean, role: AppRole): StartStep[] {
  const done = (n: number | null): boolean | null => (n == null ? null : n > 0);
  const ok: Record<StepKey, boolean | null> = {
    entity: done(f.entities),
    wallets: done(f.providerFiles) === true ? true : done(f.wallets),
    team: f.preparers == null || f.approvers == null ? null : f.preparers > 0 && f.approvers > 0,
    mfa: !mfaPending,
    invoices: done(f.orderFiles),
    run: done(f.runs),
    review: done(f.decisions),
  };
  const next = STEPS.find((s) => ok[s.key] === false)?.key;
  return STEPS.map(({ needs, ...s }) => ({
    ...s, mine: needs === null || can(role, needs),
    state: ok[s.key] === true ? "done" : ok[s.key] === null ? "unknown" : s.key === next ? "next" : "todo",
  }));
}
