import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { emptyWorkspace } from "@/lib/clearline";
import { SAMPLE_COMPANY_NAME } from "@/lib/clearline/sample/labels";
import { SAMPLE_UNITS, SAMPLE_UNITS_TOTAL, sampleProgressLabel } from "@/lib/clearline/sample/units";
import { engineStateOf } from "../engine-store";
import { withProvisioning } from "../db/provisioning";
import { requirePlatformOperator } from "../onboarding/platform";
import { AccessDenied, type Principal } from "../tenant";
import { packBase, runUnit, sampleActors } from "./build";

/**
 * v1/email-access part B: the platform console's SAMPLE COMPANY section (create, build step by step, reset, list).
 * Platform operators only (CLEARLINE_PLATFORM_CONSOLE=1 and platform_operators: anyone else gets the console's 404);
 * every write is a prov_sample_* function (drizzle/0098), which re-checks the operator. The build itself runs through
 * the app's normal services (./build.ts). A step stops starting new units after STEP_BUDGET_MS, so one request stays
 * well under the hosting's function time; the console calls the step again until the company is finished.
 */
const STEP_BUDGET_MS = Number(process.env.CLEARLINE_SAMPLE_STEP_BUDGET_MS) > 0 ? Number(process.env.CLEARLINE_SAMPLE_STEP_BUDGET_MS) : 3_000;
const LEASE_SECONDS = 60;

export interface SampleCompanyRow {
  orgId: string; slug: string; name: string; code: string; createdAt: string; unitsDone: number; unitsTotal: number; progress: string;
  finishedAt: string | null; replaces: string | null; retiredAt: string | null; replacedBy: string | null; realMembers: number; operatorIsAdmin: boolean;
}
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

export async function sampleCompanies(p: Principal): Promise<SampleCompanyRow[]> {
  await requirePlatformOperator(p);
  const rows = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_companies", []));
  return rows.map((r) => ({
    orgId: String(r.org_id), slug: String(r.slug), name: String(r.name), code: String(r.code), createdAt: iso(r.created_at)!,
    unitsDone: Number(r.units_done), unitsTotal: Number(r.units_total), progress: sampleProgressLabel(Number(r.units_done)),
    finishedAt: iso(r.finished_at), replaces: r.replaces == null ? null : String(r.replaces), retiredAt: iso(r.retired_at),
    replacedBy: r.replaced_by == null ? null : String(r.replaced_by), realMembers: Number(r.real_members), operatorIsAdmin: r.operator_is_admin === true,
  }));
}

const newCode = () => Array.from(randomBytes(8), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");

async function create(p: Principal, replaces: string | null) {
  const pack = await packBase();
  const code = newCode();
  const [r] = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_create", [
    code, SAMPLE_COMPANY_NAME, pack.timezone, engineStateOf(emptyWorkspace()), pack.people.map((x) => ({ local: x.local, name: x.name, role: x.role })), SAMPLE_UNITS_TOTAL, replaces,
  ]));
  const orgId = String(r.prov_sample_create);
  return { orgId, slug: `sample-fictional-${code}`, code, unitsDone: 0, unitsTotal: SAMPLE_UNITS_TOTAL, progress: sampleProgressLabel(0), finished: false };
}

/** A new, empty sample company (the operator is its Admin). Refused while another current sample company exists. */
export async function createSampleCompany(p: Principal) {
  await requirePlatformOperator(p);
  return create(p, null);
}

export const SampleOrgInput = z.object({ orgId: z.uuid() }).strict();

/**
 * A reset: a fresh sample company that replaces the given one. Its build runs like a new one; when it finishes, the
 * real people's active memberships move over with the same roles and the old company is retired (prov_sample_progress).
 */
export async function resetSampleCompany(p: Principal, input: z.input<typeof SampleOrgInput>) {
  const v = SampleOrgInput.parse(input);
  await requirePlatformOperator(p);
  return create(p, v.orgId);
}

export interface SampleStep { orgId: string; unitsDone: number; unitsTotal: number; progress: string; finished: boolean; busy: boolean; moved: number; timings: { unit: string; ms: number; complete: boolean }[] }

const unitName = (i: number) => {
  const u = SAMPLE_UNITS[i];
  return u.kind === "day" ? `day ${u.day} ${u.entityId}` : u.kind === "exports" ? `exports ${u.entityId}` : u.kind === "trade" ? `trade ${u.reference}` : u.kind;
};

/** One short step of the build: the next units, until the time budget is spent. Safe to call again at any time. */
export async function stepSampleCompany(p: Principal, input: z.input<typeof SampleOrgInput>, opts: { budgetMs?: number } = {}): Promise<SampleStep> {
  const v = SampleOrgInput.parse(input);
  await requirePlatformOperator(p);
  const [lease] = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_lease", [v.orgId, LEASE_SECONDS]));
  if (!lease) throw new AccessDenied(404, "Not found.");
  const total = Number(lease.units_total);
  let done = Number(lease.units_done);
  const base = { orgId: v.orgId, unitsTotal: total, moved: 0, timings: [] as SampleStep["timings"] };
  if (lease.finished === true || lease.leased !== true) {
    return { ...base, unitsDone: done, progress: sampleProgressLabel(done), finished: lease.finished === true, busy: lease.leased !== true && lease.finished !== true };
  }
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? STEP_BUDGET_MS);
  try {
    const actors = await sampleActors(p, v.orgId);
    while (done < total && Date.now() < deadline) {
      const t0 = Date.now();
      const complete = await runUnit(actors, SAMPLE_UNITS[done], deadline);
      base.timings.push({ unit: unitName(done), ms: Date.now() - t0, complete });
      if (!complete) break;
      done++;
    }
  } finally {
    // record what is done and release the lease, also when a unit failed (the next step retries it)
    const [r] = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_progress", [v.orgId, done]));
    base.moved = Number(r?.moved ?? 0);
  }
  return { ...base, unitsDone: done, progress: sampleProgressLabel(done), finished: done >= total, busy: false };
}
