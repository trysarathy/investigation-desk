/**
 * v4 M3b B159 against PostgreSQL 16: Close > "Open exceptions by type" "Export CSV"
 * (same seed as merchant-ui.test.ts). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { closeCockpitView } from "../../src/server/merchant";
import { CLOSE_TYPES_CSV_HEADER } from "../../src/lib/clearline/merchant/close-types-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `ct-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) {
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; }
    if (e instanceof RequestRefused) { expect(e.code).toBe(code); return; }
    throw e;
  }
  throw new Error(`expected refusal ${code}`);
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await runReconciliation(await ctx("ops@dunehaven-demo.example", "ae"), "ENT-AE-03", key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Open exceptions by type Export CSV (B159)", () => {
  it("holds the Close screen's rows for the entity and month in its order, exact amounts and ids, and is audited", async () => {
    const { closeTypesCsv } = await import("../../src/server/close-types-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const cc = await closeCockpitView(fin, "ENT-SG-01", "2026-11");
    expect(cc.exceptionsByType.length).toBeGreaterThan(0);
    const r = await closeTypesCsv(fin, "ENT-SG-01", "2026-11");
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(CLOSE_TYPES_CSV_HEADER.join(","));
    expect(r.rows).toBe(cc.exceptionsByType.length);
    expect(lines).toHaveLength(cc.exceptionsByType.length + 1);
    cc.exceptionsByType.forEach((g, i) => {
      expect(lines[i + 1].startsWith(`ENT-SG-01,2026-11,`)).toBe(true);
      expect(lines[i + 1]).toContain(`,${cc.currency},${g.count},`);
      for (const id of g.ids) expect(lines[i + 1]).toContain(id);
      // B168: the oldest open one of the type, as the Overview's "Oldest" column counts from
      expect(lines[i + 1].endsWith(`,${cc.oldestOpenedAt[g.type]}`)).toBe(true);
    });
    // the held payment of the seed on ENT-SG-02: one "Held by the provider" exception, owned by Treasury, nothing to explain
    const sg2 = await closeTypesCsv(fin, "ENT-SG-02", "2026-11");
    const cc2 = await closeCockpitView(fin, "ENT-SG-02", "2026-11"), cur2 = cc2.currency;
    expect(cc2.oldestOpenedAt[cc2.exceptionsByType[0].type]).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(sg2.body.trimEnd().split("\r\n").slice(1)).toEqual([`ENT-SG-02,2026-11,Held by the provider,${cur2},1,0.00,0,Treasury,EX-BK-24871,${cc2.oldestOpenedAt[cc2.exceptionsByType[0].type]}`]);
    expect(r.fileName).toMatch(/^clearline-open-exceptions-by-type-.+-ENT-SG-01-2026-11\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "close_exceptions_by_type", entityId: "ENT-SG-02", month: "2026-11", counts: { rows: 1 }, sha256: sg2.sha256 });
  });
  it("another merchant and an out-of-scope member get Not found; a bad month is refused; Operations is refused; the route needs a session", async () => {
    const { closeTypesCsv } = await import("../../src/server/close-types-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/close-types/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    await refused(closeTypesCsv(await ctx("finance@dunehaven-demo.example", "ae"), "ENT-SG-01", "2026-11"), "ACCESS_404");
    await refused(closeTypesCsv({ ...fin, entityScope: ["ENT-US-02"] }, "ENT-SG-01", "2026-11"), "ACCESS_404");
    await refused(closeTypesCsv(fin, "ENT-SG-01", "11-2026"), "BAD_MONTH");
    await refused(closeTypesCsv(await ctx("ops@straits-demo.example", "sg"), "ENT-SG-01", "2026-11"), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/close-types?entity=ENT-SG-01&month=2026-11"));
    expect([401, 403]).toContain(res.status);
  });
});
