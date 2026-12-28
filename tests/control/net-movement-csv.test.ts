/**
 * v4 M3b B266 against PostgreSQL 16: Close > "Net movement by account if every proposal were posted" "Export CSV"
 * (same seed as merchant-ui.test.ts). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { monthEnd, runReconciliation } from "../../src/server/merchant";
import { NET_MOVEMENT_CSV_HEADER } from "../../src/lib/clearline/merchant/net-movement-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `nm-key-${++n}-${Date.now()}`;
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
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Net movement by account Export CSV (B266)", () => {
  it("holds the Close screen's balances for the entity and month in its order, sums to zero, posts nothing, and is audited", async () => {
    const { netMovementCsv } = await import("../../src/server/net-movement-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const v = await monthEnd(fin, "ENT-SG-01", "2026-11");
    const entries = Object.entries(v.balances);
    expect(entries.length).toBeGreaterThan(0);
    const [journalsBefore] = await rows(sql`select count(*)::int as n, string_agg(status, ',' order by id) as s from merchant_journal_proposals where org_id = ${fin.orgId}`);
    const r = await netMovementCsv(fin, "ENT-SG-01", "2026-11");
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(NET_MOVEMENT_CSV_HEADER.join(","));
    expect(r.rows).toBe(entries.length);
    expect(lines.slice(1).map((l) => l.split(",")[2])).toEqual(entries.map(([k]) => k));
    for (const l of lines.slice(1)) expect(l.startsWith(`ENT-SG-01,2026-11,`) && l.includes(`,${v.currency},`)).toBe(true);
    // balanced proposals: the file's nets add up to zero, exactly (minor units, no float)
    const total = lines.slice(1).reduce((a, l) => a + BigInt(l.split(",").at(-1)!.replace(".", "")), 0n);
    expect(total).toBe(0n);
    expect(r.fileName).toMatch(/^clearline-net-movement-by-account-.+-ENT-SG-01-2026-11\.csv$/);
    const [journalsAfter] = await rows(sql`select count(*)::int as n, string_agg(status, ',' order by id) as s from merchant_journal_proposals where org_id = ${fin.orgId}`);
    expect(journalsAfter).toEqual(journalsBefore);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "close_net_movement", entityId: "ENT-SG-01", month: "2026-11", counts: { rows: entries.length }, sha256: r.sha256 });
  });
  it("another merchant and an out-of-scope member get Not found; a bad month is refused; Operations is refused; the route needs a session", async () => {
    const { netMovementCsv } = await import("../../src/server/net-movement-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/net-movement/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    await refused(netMovementCsv(await ctx("finance@dunehaven-demo.example", "ae"), "ENT-SG-01", "2026-11"), "ACCESS_404");
    await refused(netMovementCsv({ ...fin, entityScope: ["ENT-US-02"] }, "ENT-SG-01", "2026-11"), "ACCESS_404");
    await refused(netMovementCsv(fin, "ENT-SG-01", "11-2026"), "BAD_MONTH");
    await refused(netMovementCsv(await ctx("ops@straits-demo.example", "sg"), "ENT-SG-01", "2026-11"), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/net-movement?entity=ENT-SG-01&month=2026-11"));
    expect([401, 403]).toContain(res.status);
  });
});
