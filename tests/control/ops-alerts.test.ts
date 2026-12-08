/**
 * feat/ops-alerts against PostgreSQL 16 (drizzle/0105): server errors stored without their message, the cron-run record,
 * the daily digest's counts and e-mail, the platform health page's data, and exactly which login may do what.
 * Every organisation, person and payment here is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetBlank } from "./harness";
import { seedLiveMerchants, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { createUser } from "../../src/server/admin";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { DatabaseErrorTracker, setErrorTrackerForTests } from "../../src/server/ops/errors";
import { log } from "../../src/server/ops/log";
import { runOpsDigest } from "../../src/server/ops/digest";
import { recordCronRun } from "../../src/server/ops/cron-runs";
import { platformHealth } from "../../src/server/ops/platform-health";
import type { EmailMessage } from "../../src/server/email/sender";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;

let s: LiveSeed;
let operator: { userId: string; name: string; email: string };
let outsider: { userId: string; name: string; email: string };
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected a refusal matching ${re}`);
}
const asLogin = async (url: string | undefined, q: string) => {
  const pool = new Pool({ connectionString: url, max: 1 });
  try { return await pool.query(q); } finally { await pool.end(); }
};
const failedJob = (orgId: string, entity: string, user: string, error: string) =>
  ownerDb().execute(sql`insert into chain_check_jobs (org_id, entity_id, order_id, batch_id, requested_by, status, attempts, max_attempts, last_error, finished_at)
    values (${orgId}, ${entity}, ${`ORD-${Math.random().toString(36).slice(2, 8)}`}, gen_random_uuid(), ${user}, 'failed', 4, 4, ${error}, now())`);

beforeAll(async () => {
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  await resetBlank();
  const db = ownerDb();
  s = await seedLiveMerchants(db, "-opsal");
  const op = await createUser(db, { email: "operator@platform-opsal.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-opsal.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-opsal.example" };
  const out = await createUser(db, { email: "outsider@platform-opsal.example", name: "Outsider (fictional)", password: PASSWORD });
  outsider = { userId: out, name: "Outsider (fictional)", email: "outsider@platform-opsal.example" };
  await db.execute(sql`delete from ops_error_events`);
  await db.execute(sql`delete from ops_cron_runs`);
}, 300_000);
afterAll(async () => {
  setErrorTrackerForTests(undefined);
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

describe("who may do what with the new objects", () => {
  it("runtime: may record an error and nothing else; jobs: record a cron run and read the digest; provisioning: the health page only", async () => {
    const f = (role: string, fn: string) => sql`has_function_privilege(${role}, ${fn}, 'EXECUTE')`;
    expect(await rows(sql`select
      ${f("clearline_runtime", "ops_record_error(text,text,text,text)")} as rt_err, ${f("clearline_runtime", "ops_record_cron_run(text,boolean,integer,integer)")} as rt_cron,
      ${f("clearline_runtime", "ops_digest(timestamptz)")} as rt_digest, ${f("clearline_runtime", "ops_counts(timestamptz)")} as rt_counts, ${f("clearline_runtime", "prov_ops_health()")} as rt_health,
      ${f("clearline_jobs", "ops_record_error(text,text,text,text)")} as jb_err, ${f("clearline_jobs", "ops_record_cron_run(text,boolean,integer,integer)")} as jb_cron,
      ${f("clearline_jobs", "ops_digest(timestamptz)")} as jb_digest, ${f("clearline_jobs", "ops_counts(timestamptz)")} as jb_counts, ${f("clearline_jobs", "prov_ops_health()")} as jb_health,
      ${f("clearline_provisioning", "prov_ops_health()")} as pv_health, ${f("clearline_provisioning", "ops_digest(timestamptz)")} as pv_digest, ${f("clearline_provisioning", "ops_record_error(text,text,text,text)")} as pv_err`))
      .toEqual([{ rt_err: true, rt_cron: false, rt_digest: false, rt_counts: false, rt_health: false,
        jb_err: true, jb_cron: true, jb_digest: true, jb_counts: false, jb_health: false,
        pv_health: true, pv_digest: false, pv_err: false }]);
    for (const table of ["ops_error_events", "ops_cron_runs"]) {
      for (const role of ["clearline_runtime", "clearline_jobs", "clearline_provisioning"]) {
        expect((await rows(sql`select has_table_privilege(${role}, ${table}, 'SELECT,INSERT,UPDATE,DELETE') as any`))[0].any, `${role} on ${table}`).toBe(false);
      }
      expect(await rows(sql`select relrowsecurity as on, relforcerowsecurity as forced from pg_class where relname = ${table}`)).toEqual([{ on: true, forced: true }]);
    }
    await refused(asLogin(process.env.CLEARLINE_TEST_RUNTIME_URL, "select * from ops_error_events"), /permission denied/);
    await refused(asLogin(process.env.CLEARLINE_TEST_RUNTIME_URL, "select ops_digest(now())"), /permission denied/);
    await refused(asLogin(process.env.CLEARLINE_TEST_JOBS_URL, "select * from ops_cron_runs"), /permission denied/);
  });
});

describe("server errors are stored without their message", () => {
  it("log.error with CLEARLINE_ERROR_TRACKER=database stores the event, type and code only, through the runtime login", async () => {
    await ownerDb().execute(sql`delete from ops_error_events`);
    setErrorTrackerForTests(new DatabaseErrorTracker({ CLEARLINE_DEPLOY_ENV: "ci", CLEARLINE_RELEASE: "test-rel" }));
    const err = Object.assign(new Error("duplicate key for payer alice@example.com 0xabc123"), { code: "23505" });
    log.error("api_unexpected_error", err, { orgId: s.orgs.a });
    await expect.poll(async () => (await rows(sql`select count(*)::int as n from ops_error_events`))[0].n, { timeout: 5000 }).toBe(1);
    const [row] = await rows(sql`select event, error_type, code, release from ops_error_events`);
    expect(row).toEqual({ event: "api_unexpected_error", error_type: "Error", code: "23505", release: "test-rel" });
    // nothing of the message or the fields reaches the table
    expect(JSON.stringify(await rows(sql`select * from ops_error_events`))).not.toMatch(/alice|0xabc|duplicate|payer/);
  });

  it("anything that is not a plain name is replaced, and at most 500 an hour are kept", async () => {
    await ownerDb().execute(sql`delete from ops_error_events`);
    const r = await asLogin(process.env.CLEARLINE_TEST_RUNTIME_URL, "select ops_record_error('Bad Event; drop', 'Type with spaces', 'code''x', 'rel ease') as ok");
    expect(r.rows[0].ok).toBe(true);
    expect(await rows(sql`select event, error_type, code, release from ops_error_events`)).toEqual([{ event: "unknown", error_type: "Error", code: null, release: null }]);
    await ownerDb().execute(sql`insert into ops_error_events (event, error_type) select 'storm', 'Error' from generate_series(1, 499)`);
    const capped = await asLogin(process.env.CLEARLINE_TEST_RUNTIME_URL, "select ops_record_error('storm', 'Error', null, null) as ok");
    expect(capped.rows[0].ok).toBe(false);
    expect((await rows(sql`select count(*)::int as n from ops_error_events`))[0].n).toBe(500);
    // an old row is pruned by the next insert
    await ownerDb().execute(sql`delete from ops_error_events`);
    await ownerDb().execute(sql`insert into ops_error_events (at, event, error_type) values (now() - interval '31 days', 'old', 'Error')`);
    await asLogin(process.env.CLEARLINE_TEST_RUNTIME_URL, "select ops_record_error('new_one', 'Error', null, null)");
    expect((await rows(sql`select event from ops_error_events`)).map((x) => x.event)).toEqual(["new_one"]);
  });

  it("a failure to store is swallowed (reporting never raises another error)", async () => {
    const t = new DatabaseErrorTracker({}, async () => { throw new Error("database down"); });
    await expect(t.captureException(new Error("x"), { event: "request_error" })).resolves.toBeUndefined();
  });
});

describe("the daily digest", () => {
  it("counts errors, failed chain checks, failed Xero postings and cron runs since the last digest, and e-mails counts only", async () => {
    const db = ownerDb();
    await db.execute(sql`delete from ops_error_events`); await db.execute(sql`delete from ops_cron_runs`);
    await db.execute(sql`insert into ops_error_events (event, error_type, code) values ('api_unexpected_error', 'Error', '23505'), ('api_unexpected_error', 'Error', '23505'), ('request_error', 'TypeError', null)`);
    await failedJob(s.orgs.a, "ENT-LIVE-SG", s.users["ops@live-a.example"], "The chain provider did not answer after 4 tries.");
    await recordCronRun(jobsDb(), "chain_checks", true, 3, 1);
    const sent: EmailMessage[] = [];
    const now = new Date();
    const r = await runOpsDigest({ queue: jobsDb(), sender: { async send(m) { sent.push(m); } }, to: ["founder@clearline-ops.example"], now, origin: "https://app.example" });
    expect(r.sent).toBe(1);
    expect(sent[0].to).toBe("founder@clearline-ops.example");
    expect(sent[0].kind).toBe("ops_digest");
    expect(sent[0].subject).toBe("Clearline daily: 3 server errors, 1 failed chain check");
    expect(sent[0].text).toContain("2 x api_unexpected_error Error (23505)");
    expect(sent[0].text).toContain("Chain checks failed: 1");
    expect(sent[0].text).toContain("https://app.example/control/platform/health");
    // counts only: no organisation, entity, person or stored failure text
    expect(sent[0].text).not.toMatch(new RegExp(`${s.slugs.a}|ENT-LIVE-SG|live-a\\.example|did not answer`));
    // the digest is recorded, and the next one counts only what happened after it
    expect((await rows(sql`select name, ok, processed from ops_cron_runs where name = 'ops_digest'`))).toEqual([{ name: "ops_digest", ok: true, processed: 1 }]);
    const again: EmailMessage[] = [];
    await runOpsDigest({ queue: jobsDb(), sender: { async send(m) { again.push(m); } }, to: ["founder@clearline-ops.example"], now: new Date(now.getTime() + 60_000) });
    expect(again[0].subject).toBe("Clearline daily: all clear");
  });

  it("a sender failure is recorded as a failed digest and raised", async () => {
    await expect(runOpsDigest({ queue: jobsDb(), sender: { async send() { throw new Error("mail down"); } }, to: ["founder@clearline-ops.example"] })).rejects.toThrow("mail down");
    expect((await rows(sql`select ok, failed from ops_cron_runs where name = 'ops_digest' order by at desc, id desc limit 1`))).toEqual([{ ok: false, failed: 1 }]);
  });
});

describe("the platform health page's data", () => {
  it("a platform operator sees the database, the last cron run, queued and failed jobs and the latest failures with the organisation", async () => {
    const h = await platformHealth(operator);
    expect(h.database).toBe("ok");
    if (h.database !== "ok") return;
    expect(h.counts.cron.chain_checks).toMatchObject({ ok: true, processed: 3, failed: 1 });
    expect(h.counts.chain_jobs_failed).toBeGreaterThanOrEqual(1);
    expect(h.failedChainJobs[0]).toMatchObject({ org: s.slugs.a, entity: "ENT-LIVE-SG", error: "The chain provider did not answer after 4 tries.", attempts: 4 });
    expect(Array.isArray(h.failedXeroDrafts)).toBe(true);
  });

  it("anyone else gets not found; the provisioning login refuses a non-operator in the database too", async () => {
    await refused(platformHealth(outsider), /Not found/);
    const pool = new Pool({ connectionString: process.env.CLEARLINE_TEST_PROVISIONING_URL, max: 1 });
    try {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.user_id', $1, true)", [outsider.userId]);
        await refused(c.query("select prov_ops_health()"), /platform operator/);
        await c.query("rollback");
      } finally { c.release(); }
    } finally { await pool.end(); }
  });
});
