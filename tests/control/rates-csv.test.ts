/**
 * v4 M3b B163 against PostgreSQL 16: Settings > "Recorded exchange rates" "Export CSV" (same seed as rates.test.ts).
 * Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { decideMerchantApproval } from "../../src/server/merchant-ui";
import { proposeRate, ratesView } from "../../src/server/rates";
import { RATES_CSV_HEADER } from "../../src/lib/clearline/merchant/rates-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, n = 0;
const key = () => `rates-csv-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG = "sg"): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const SOURCE = "=Fictional Bank, closing price";

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example"), approver = await ctx("approver@straits-demo.example");
  const r = (await proposeRate(ops, { entityId: "ENT-SG-01", symbol: "USDT", currency: "SGD", rate: "1.3412", date: "2026-11-10", time: "00:00", source: SOURCE }, key())).body;
  await decideMerchantApproval(approver, r.requestId, { decision: "approve", reason: "Checked against the bank's page.", payloadSha256: r.payloadSha256 }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Recorded exchange rates Export CSV (B163)", () => {
  it("holds the table's rates in its order, exact, formula-safe, and is audited", async () => {
    const { ratesCsv } = await import("../../src/server/rates-csv");
    const fin = await ctx("finance@straits-demo.example");
    const v = await ratesView(fin);
    expect(v.recorded.length).toBeGreaterThan(0);
    const r = await ratesCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(RATES_CSV_HEADER.join(","));
    expect(r.rates).toBe(v.recorded.length);
    expect(lines.length - 1).toBe(v.recorded.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(v.recorded.map((x) => new Date(x.observedAt).toISOString()));
    const ours = lines.find((l) => l.includes("Fictional Bank"))!;
    expect(ours).toContain(",USDT,SGD,1.3412,");
    expect(ours).toContain("ENT-SG-01");
    expect(ours).not.toMatch(/,=Fictional/); // made safe for a spreadsheet
    expect(r.fileName).toMatch(/^clearline-exchange-rates-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "exchange_rates", counts: { rates: v.recorded.length }, sha256: r.sha256 });
    expect((await ratesCsv(fin)).sha256).toBe(r.sha256); // the export's own audit row does not change the file
    expect((await ratesCsv(await ctx("approver@straits-demo.example"))).sha256).toBe(r.sha256);
  });
  it("leaves out another entity's rate and another merchant's; Operations is refused; the route needs a session", async () => {
    const { ratesCsv } = await import("../../src/server/rates-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/rates/route");
    const fin = await ctx("finance@straits-demo.example");
    expect((await ratesCsv({ ...fin, entityScope: ["ENT-US-02"] })).body).not.toContain("Fictional Bank");
    expect((await ratesCsv(await ctx("finance@dunehaven-demo.example", "ae"))).body).not.toContain("Fictional Bank");
    expect(await status(ratesCsv(await ctx("ops@straits-demo.example")))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/rates"));
    expect([401, 403]).toContain(res.status);
  });
});
