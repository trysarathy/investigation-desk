/**
 * v4 M3b B165 against PostgreSQL 16: Overview > "Connectors" "Export CSV" (same seed as merchant-ui.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { merchantShell } from "../../src/server/merchant-ui";
import { overviewView } from "../../src/server/overview";
import { OVERVIEW_CONNECTORS_CSV_HEADER } from "../../src/lib/clearline/merchant/overview-connectors-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `oc-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied || e instanceof RequestRefused) return e.status; throw e; }
  return 200;
}
const ENTITY = "ENT-SG-01";

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

const monthOf = async (c: TenantContext) => (await merchantShell(c)).entities.find((e) => e.id === ENTITY)!.months.at(-1)!;

describe("Overview connectors Export CSV (B165)", () => {
  it("holds the Overview's Connectors rows in its order and words, and is audited", async () => {
    const { overviewConnectorsCsv } = await import("../../src/server/overview-connectors-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const month = await monthOf(fin);
    const ov = await overviewView(fin, ENTITY, month);
    expect(ov.connectors.length).toBeGreaterThan(0);
    const r = await overviewConnectorsCsv(fin, ENTITY, month);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(OVERVIEW_CONNECTORS_CSV_HEADER.join(","));
    expect(r.rows).toBe(ov.connectors.length);
    expect(lines.slice(1).every((l) => l.startsWith(`${ENTITY},${month},`))).toBe(true);
    for (const c of ov.connectors) expect(r.body).toContain(c.status);
    expect(r.fileName).toBe(`clearline-connectors-${fin.orgSlug}-${ENTITY}-${month}.csv`);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "overview_connectors", entityId: ENTITY, month, counts: { rows: ov.connectors.length }, sha256: r.sha256 });
    expect((await overviewConnectorsCsv(await ctx("approver@straits-demo.example", "sg"), ENTITY, month)).rows).toBe(r.rows);
  });
  it("another merchant and an out-of-scope member get Not found; a bad month is refused; Operations 403; the route needs a session", async () => {
    const { overviewConnectorsCsv } = await import("../../src/server/overview-connectors-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/overview-connectors/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const month = await monthOf(fin);
    expect(await status(overviewConnectorsCsv(await ctx("finance@dunehaven-demo.example", "ae"), ENTITY, month))).toBe(404);
    expect(await status(overviewConnectorsCsv({ ...fin, entityScope: ["ENT-US-02"] }, ENTITY, month))).toBe(404);
    expect(await status(overviewConnectorsCsv(fin, ENTITY, "2026-1"))).toBe(422);
    expect(await status(overviewConnectorsCsv(await ctx("ops@straits-demo.example", "sg"), ENTITY, month))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/overview-connectors?entity=${ENTITY}&month=${month}`));
    expect([401, 403]).toContain(res.status);
  });
});
