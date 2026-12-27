/**
 * v4 M3b Runs > Job queue "Export CSV" (B253) against PostgreSQL 16: the queue's rows in its order, entity scope
 * kept (a job of the whole organisation only with every entity), another merchant's jobs never in the file, audited
 * with the count and SHA-256 only, refused to a role without exports, and the route needs a session.
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { listJobs } from "../../src/server/job-queue";
import { jobsCsv } from "../../src/server/jobs-csv";
import { GET as exportJobs } from "../../src/app/api/control/merchant/exports/jobs/route";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const addJob = (o: Partial<typeof t.jobs.$inferInsert> & { orgId: string; runAs: string | null }) =>
  ownerDb().insert(t.jobs).values({ trigger: "schedule", dedupeKey: `jobs-csv:${++n}`, runAfter: new Date("2026-01-01T00:00:00Z"), ...o }).returning().then((r) => r[0]);
const lines = (body: string) => body.trimEnd().split("\r\n");
const HEADER = "queued_at,job,entity,trigger,status,error_code,stage,attempts,max_attempts,taken_back,run_id,finished_at,steps,job_id";

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  await ownerDb().delete(t.jobs);
  const runAs = seed.users["ops@straits-demo.example"];
  await addJob({ orgId: seed.orgs.sg, entityId: "ENT-SG-01", runAs, createdAt: new Date("2026-12-01T01:00:00Z") });
  await addJob({ orgId: seed.orgs.sg, entityId: "ENT-SG-02", runAs, trigger: "manual", status: "dead", lastErrorCode: "ENGINE_FAILED", attempts: 5, createdAt: new Date("2026-12-02T01:00:00Z") });
  await addJob({ orgId: seed.orgs.sg, entityId: null, kind: "retention", runAs: null, createdAt: new Date("2026-12-03T01:00:00Z") });
  await addJob({ orgId: seed.orgs.ae, entityId: "ENT-AE-03", runAs: seed.users["ops@dunehaven-demo.example"] ?? runAs, createdAt: new Date("2026-12-04T01:00:00Z") });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Runs > Job queue Export CSV (B253)", () => {
  it("the queue's rows in its order, in the screen's words, audited with the count and SHA-256 only", async () => {
    const finance = await ctx("finance@straits-demo.example", "sg");
    const { jobs } = await listJobs(finance, { limit: 100 });
    const r = await jobsCsv(finance);
    const ls = lines(r.body);
    expect(ls[0]).toBe(HEADER);
    expect(r.jobs).toBe(jobs.length);
    expect(jobs.length).toBe(3);
    expect(ls.slice(1).map((l) => l.split(",").at(-1))).toEqual(jobs.map((j) => j.id));
    expect(ls[1].split(",").slice(0, 5)).toEqual(["2026-12-03T01:00:00.000Z", "Retention", "(organisation)", "Daily schedule", "Queued"]);
    expect(ls[2].split(",").slice(0, 8)).toEqual(["2026-12-02T01:00:00.000Z", "Reconciliation", "ENT-SG-02", "Asked by a member", "Failed (dead-letter)", "ENGINE_FAILED", "", "5"]);
    expect(ls[3].split(",")[6]).toBe("Waiting for the worker");
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${finance.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(finance.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "jobs", counts: { jobs: 3 }, sha256: r.sha256 });
    expect(JSON.stringify(rec.details)).not.toContain("ENT-SG-02");
  });
  it("keeps the entity scope: a scoped member sees only its entity's jobs, never the organisation's", async () => {
    const finance = await ctx("finance@straits-demo.example", "sg");
    const one = lines((await jobsCsv({ ...finance, entityScope: ["ENT-SG-02"] })).body);
    expect(one.slice(1).map((l) => l.split(",")[2])).toEqual(["ENT-SG-02"]);
    expect((await jobsCsv({ ...finance, entityScope: ["ENT-NONE"] })).body).toBe(`${HEADER}\r\n`);
  });
  it("another merchant's jobs are never in the file", async () => {
    const body = (await jobsCsv(await ctx("finance@straits-demo.example", "sg"))).body;
    expect(body).not.toContain("ENT-AE-03");
  });
  it("is refused to a role without exports, and the route needs a session", async () => {
    await expect(jobsCsv(await ctx("ops@straits-demo.example", "sg"))).rejects.toMatchObject({ status: 403 });
    const res = await exportJobs(new Request("http://127.0.0.1/api/control/merchant/exports/jobs"));
    expect([401, 403]).toContain(res.status);
  });
});
