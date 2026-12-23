/**
 * v4 M3b B154 against PostgreSQL 16: Pilot metrics > "Reviewed sample" "Export CSV" (same seed as merchant-ui.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { recordMatchReview, runReconciliation } from "../../src/server/merchant";
import { pilotSample } from "../../src/server/provider";
import { PILOT_SAMPLE_CSV_HEADER } from "../../src/lib/clearline/merchant/pilot-sample-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `ps-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function denied(p: Promise<unknown>, status: number) {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(AccessDenied); expect((e as AccessDenied).status).toBe(status); return; }
  throw new Error(`expected AccessDenied ${status}`);
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await runReconciliation(await ctx("ops@dunehaven-demo.example", "ae"), "ENT-AE-03", key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Pilot reviewed sample Export CSV (B154)", () => {
  it("holds the screen's rows in its order with the reviews made, and is audited", async () => {
    const { pilotSampleCsv } = await import("../../src/server/pilot-sample-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const before = await pilotSample(fin);
    expect(before.sample.length).toBeGreaterThan(1);
    await recordMatchReview(fin, before.sample[0].orderId, { verdict: "correct" }, key());
    await recordMatchReview(fin, before.sample[1].orderId, { verdict: "wrong" }, key());
    const v = await pilotSample(fin);
    const r = await pilotSampleCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PILOT_SAMPLE_CSV_HEADER.join(","));
    expect(r.rows).toBe(v.sample.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(v.sample.map((x) => x.orderId));
    expect(lines[1]).toMatch(/,yes,1,0,correct /);
    expect(lines[2]).toMatch(/,yes,0,1,wrong /);
    expect(lines[3]).toMatch(/,no,0,0,$/);
    expect(r.body).not.toMatch(/@straits-demo/); // reviewer names only, never an email address
    expect(r.fileName).toMatch(/^clearline-pilot-sample-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "pilot_reviewed_sample", counts: { rows: v.sample.length }, sha256: r.sha256 });
  });
  it("keeps to the member's entities and organisation; Operations is refused; the route needs a session", async () => {
    const { pilotSampleCsv } = await import("../../src/server/pilot-sample-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/pilot-sample/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const scoped = await pilotSampleCsv({ ...fin, entityScope: ["ENT-US-02"] });
    expect(scoped.rows).toBe((await pilotSample({ ...fin, entityScope: ["ENT-US-02"] })).sample.length);
    const all = new Set((await pilotSample(fin)).sample.map((x) => x.orderId));
    const other = await pilotSampleCsv(await ctx("finance@dunehaven-demo.example", "ae"));
    for (const l of other.body.trimEnd().split("\r\n").slice(1)) expect(all.has(l.split(",")[0])).toBe(false);
    await denied(pilotSampleCsv(await ctx("ops@straits-demo.example", "sg")), 403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/pilot-sample"));
    expect([401, 403]).toContain(res.status);
  });
});
