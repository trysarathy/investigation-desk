import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { emptyWorkspace } from "@/lib/clearline";
import { SAMPLE_COMPANY_NAME } from "@/lib/clearline/sample/labels";
import { SAMPLE_UNITS, SAMPLE_UNITS_TOTAL, sampleProgressLabel } from "@/lib/clearline/sample/units";
import { engineStateOf } from "../engine-store";
import { withProvisioning } from "../db/provisioning";
import { requirePlatformOperator } from "../onboarding/platform";
import { RequestRefused } from "../errors";
import { AccessDenied, type Principal } from "../tenant";
import { packBase, runUnit, sampleActors } from "./build";

/**
 * v1/email-access part B: the platform console's SAMPLE COMPANY section (create, build step by step, reset, list).
 * Platform operators only (CLEARLINE_PLATFORM_CONSOLE=1 and platform_operators: anyone else gets the console's 404);
 * every write is a prov_sample_* function (drizzle/0098), which re-checks the operator. The build itself runs through
 * the app's normal services (./build.ts). A step stops starting new units after STEP_BUDGET_MS, so one request stays
 * well under the hosting's function time. fix/sample-company-server-build: the server drives the build itself
 * (driveSampleCompanies, below); the console's step is a nudge that shares the same lease.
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

/**
 * v4 P0: retire an UNFINISHED sample company (e.g. one stuck on an older sample pack) from the console. Nothing is
 * deleted; the database records who and when (prov_sample_retire, drizzle/0129). A finished one is reset instead.
 */
export async function retireSampleCompany(p: Principal, input: z.input<typeof SampleOrgInput>) {
  const v = SampleOrgInput.parse(input);
  await requirePlatformOperator(p);
  await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_retire", [v.orgId]));
  return { orgId: v.orgId, retired: true };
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
  // the operator may nudge the build; the build itself always runs as the service account (drizzle/0111)
  return step(SAMPLE_BUILDER, v.orgId, opts.budgetMs ?? STEP_BUDGET_MS, runUnit);
}

/**
 * feat/sample-builder-service-account (founder decision, 16 Dec 2026): who builds a sample company. A named service
 * account, not a person: it can never sign in (no accounts row, an .invalid address), is not a platform operator, and
 * is Admin of a sample company only while that company is being built (drizzle/0111). The audit trail records each
 * build step as this account.
 */
export const SAMPLE_BUILDER: Principal = Object.freeze({
  userId: "svc-sample-company-builder", name: "Clearline sample company builder (service account)", email: "sample-company-builder@service.invalid",
});

/** A failure's reason code for the progress row: an error's own code, never its message (no secret can land there). */
export const failureCode = (e: unknown) => {
  const c = (e as { code?: unknown }).code;
  return typeof c === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(c) ? c : e instanceof AccessDenied ? "ACCESS_DENIED" : "STEP_FAILED";
};

/**
 * v4 P0: a unit's own "not found" / "refused" (an entity, person or record missing from this company) said plainly,
 * with the step it happened in. Only callers that already passed the operator check (or the server driver) get here,
 * so this discloses nothing to anyone else; the console's own 404 for non-operators is unchanged.
 */
export function stepRefusal(e: unknown, done: number, total: number): unknown {
  if (!(e instanceof AccessDenied) || e.status === 401) return e;
  const where = `Step ${done + 1} of ${total} (${unitName(done)})`;
  return e.status === 404
    ? new RequestRefused(409, "SAMPLE_STEP_NOT_FOUND", `${where} stopped: something it needs (an entity, a person or a record of the current sample data) is not in this sample company. Press \u201cStart a fresh sample company\u201d.`)
    : new RequestRefused(409, "SAMPLE_STEP_REFUSED", `${where} stopped: the database refused it for one of the company\u2019s fictional people (${e.message}) Press \u201cStart a fresh sample company\u201d.`);
}

type UnitRunner = typeof runUnit;
/** The build's step, as `operator` (SAMPLE_BUILDER, the company's Admin while it is built). Under the lease (drizzle/0098), so two callers never apply a unit twice. */
async function step(operator: Principal, orgId: string, budgetMs: number, run: UnitRunner): Promise<SampleStep> {
  const [lease] = await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_lease", [orgId, LEASE_SECONDS]));
  if (!lease) throw new RequestRefused(409, "SAMPLE_NOT_FOUND", "This sample company was not found. Reload the page.");
  const total = Number(lease.units_total);
  let done = Number(lease.units_done);
  const base = { orgId, unitsTotal: total, moved: 0, timings: [] as SampleStep["timings"] };
  if (lease.finished === true || lease.leased !== true) {
    return { ...base, unitsDone: done, progress: sampleProgressLabel(done), finished: lease.finished === true, busy: lease.leased !== true && lease.finished !== true };
  }
  const deadline = Date.now() + budgetMs;
  try {
    // v4 P0: a company started from an older sample pack has other steps than the code; it can never be finished
    if (total !== SAMPLE_UNITS_TOTAL) {
      throw new RequestRefused(409, "SAMPLE_OLD_PACK", `This sample company was started from an older version of the sample data (${total} steps; the current version has ${SAMPLE_UNITS_TOTAL}), so it cannot be finished. Press \u201cStart a fresh sample company\u201d: the fresh one replaces it when it is ready.`);
    }
    // v4 P0: give back what the build needs if it is missing (the builder's Admin membership, a fictional person)
    const pack = await packBase();
    await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_repair", [orgId, pack.people.map((x) => ({ local: x.local, name: x.name, role: x.role }))]));
    const actors = await sampleActors(operator, orgId);
    while (done < total && Date.now() < deadline) {
      const t0 = Date.now();
      const complete = await run(actors, SAMPLE_UNITS[done], deadline).catch((e) => { throw stepRefusal(e, done, total); });
      base.timings.push({ unit: unitName(done), ms: Date.now() - t0, complete });
      if (!complete) break;
      done++;
    }
  } catch (e) {
    // record what is done and the failure (its code and time; the lease is released and the next try backs off), then
    // rethrow: the operator's tab shows it, the driver logs it. Recording must never hide the unit's own error.
    await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_progress", [orgId, done])).catch(() => undefined);
    await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_failed", [orgId, failureCode(e)])).catch(() => undefined);
    throw e;
  }
  // record what is done and release the lease
  const [r] = await withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_sample_progress", [orgId, done]));
  base.moved = Number(r?.moved ?? 0);
  return { ...base, unitsDone: done, progress: sampleProgressLabel(done), finished: done >= total, busy: false };
}

/**
 * fix/sample-company-server-build: the SERVER-SIDE driver (the cron route /api/control/cron/sample-company and the job
 * worker). Steps every unfinished, current sample company whose lease is free and whose backoff has passed
 * (prov_sample_due), as the sample company builder service account (SAMPLE_BUILDER), until `budgetMs` is spent. No browser needed; the console's
 * "Continue building" is only a nudge now. A failing company is recorded (prov_sample_failed) and the next one goes on.
 */
export async function driveSampleCompanies(opts: { budgetMs?: number; run?: UnitRunner } = {}) {
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  const due = await withProvisioning({}, (tx) => tx.call("prov_sample_due", [5]));
  const out = { due: due.length, stepped: 0, busy: 0, finished: 0, failed: [] as { orgId: string; code: string }[], units: 0 };
  for (const d of due) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    try {
      const r = await step(SAMPLE_BUILDER, String(d.org_id), left, opts.run ?? runUnit);
      if (r.busy) out.busy++; else out.stepped++;
      out.units += r.timings.filter((x) => x.complete).length;
      if (r.finished && !r.busy) out.finished++;
    } catch (e) { out.failed.push({ orgId: String(d.org_id), code: failureCode(e) }); }
  }
  return out;
}

export interface SampleFailure { orgId: string; code: string; at: string; failures: number; nextAttemptAt: string | null }
/** Each sample company's last recorded failure, for the console (platform operators only). */
export async function sampleFailures(p: Principal): Promise<SampleFailure[]> {
  await requirePlatformOperator(p);
  const rows = await withProvisioning({ userId: p.userId }, (tx) => tx.call("prov_sample_failures", []));
  return rows.map((r) => ({ orgId: String(r.org_id), code: String(r.last_error_code), at: iso(r.last_error_at)!, failures: Number(r.failures), nextAttemptAt: iso(r.next_attempt_at) }));
}
