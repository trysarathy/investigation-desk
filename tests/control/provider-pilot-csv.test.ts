/**
 * v4 M3b B156 against PostgreSQL 16: provider console > Pilot metrics > Per merchant "Export CSV" (same seed as
 * provider-console.test.ts). Aggregates only, this provider's merchants only, Provider Admin and Provider Ops only.
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { logMinutes, recordMatchReview, runReconciliation } from "../../src/server/merchant";
import { pilotSample, providerPilotMetrics } from "../../src/server/provider";
import { PROVIDER_PILOT_CSV_HEADER } from "../../src/lib/clearline/merchant/provider-pilot-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let other: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pp-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug, provider: MERCHANT_SEED_ORGS.provider.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function denied(p: Promise<unknown>, status: number) {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(AccessDenied); expect((e as AccessDenied).status).toBe(status); return; }
  throw new Error(`expected AccessDenied ${status}`);
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  other = await seedMerchantCases(ownerDb(), { password: PASSWORD, suffix: "-x" });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await runReconciliation(await ctx("ops@dunehaven-demo.example", "ae"), "ENT-AE-03", key());
  const fin = await ctx("finance@straits-demo.example", "sg");
  const s = await pilotSample(fin);
  await recordMatchReview(fin, s.sample[0].orderId, { verdict: "correct" }, key());
  await recordMatchReview(await ctx("approver@straits-demo.example", "sg"), s.sample[1].orderId, { verdict: "wrong", note: "Should have been reviewed (fictional)." }, key());
  await logMinutes(fin, { day: "2026-11-25", minutes: 25 }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Provider pilot metrics Export CSV (B156)", () => {
  it("holds the screen's merchants in its order with the same aggregates, and is audited", async () => {
    const { providerPilotCsv } = await import("../../src/server/provider-pilot-csv");
    const pv = await ctx("ops@northwind-pay.example", "provider");
    const v = await providerPilotMetrics(pv);
    const r = await providerPilotCsv(pv);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PROVIDER_PILOT_CSV_HEADER.join(","));
    expect(r.rows).toBe(v.merchants.length);
    expect(lines.slice(1).map((l) => l.split(",")[0].replace(/^"|"$/g, ""))).toEqual(v.merchants.map((m) => m.name));
    const sg = v.merchants.find((m) => m.name.startsWith("Straits"))!;
    const line = lines.find((l) => l.startsWith("Straits"))!;
    // payments 46, 91.3% automatic, 2 reviewed of which 1 wrong, 6.5 per 100, …, 4 of 4 batches tied, 25 minutes
    expect(line).toMatch(/^Straits Demo Group \(fictional\),46,91\.3,2,1,6\.5,/);
    expect(line.endsWith(`,${sg.batches},${sg.batchesTied},25`)).toBe(true);
    expect(line).toContain(`,${sg.exceptionRate.openExceptions},${sg.exceptionRate.reconciledPayments},${sg.exceptionRate.openBatchNotTied},`);
    // aggregates only: no merchant id, no order, bank reference or reviewer note, never another provider's merchant
    for (const m of v.merchants) expect(r.body).not.toContain(m.merchantOrgId);
    expect(r.body).not.toMatch(/BK-\d|ORD-|INV-|Should have been/);
    expect(r.body).not.toContain(other.orgs.sg);
    expect(r.fileName).toMatch(/^clearline-provider-pilot-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${pv.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(pv.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "provider_pilot", counts: { rows: v.merchants.length }, sha256: r.sha256 });
  });
  it("Provider Admin may export too; a merchant's members are refused; the route needs a session", async () => {
    const { providerPilotCsv } = await import("../../src/server/provider-pilot-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/provider-pilot/route");
    expect((await providerPilotCsv(await ctx("admin@northwind-pay.example", "provider"))).rows).toBe(2);
    for (const email of ["admin@straits-demo.example", "finance@straits-demo.example"]) await denied(providerPilotCsv(await ctx(email, "sg")), 403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/provider-pilot"));
    expect([401, 403]).toContain(res.status);
  });
});
