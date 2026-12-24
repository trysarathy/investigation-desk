/**
 * v4 M3b B164 against PostgreSQL 16: Daily report > "Per entity" "Export CSV" (same seed as merchant-ui.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { dailyReports, runReconciliation } from "../../src/server/merchant";
import { merchantShell } from "../../src/server/merchant-ui";
import { DAILY_REPORT_CSV_HEADER } from "../../src/lib/clearline/merchant/daily-report-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `dr-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied || e instanceof RequestRefused) return e.status; throw e; }
  return 200;
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Daily report Export CSV (B164)", () => {
  it("holds the Per entity rows for the day, in the page's order, with the page's counts, and is audited", async () => {
    const { dailyReportCsv } = await import("../../src/server/daily-report-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const shell = await merchantShell(fin);
    const date = [...new Set(shell.entities.flatMap((e) => e.days))].sort().at(-1)!;
    const want = shell.entities.filter((e) => e.days.includes(date));
    expect(want.length).toBeGreaterThan(0);
    const r = await dailyReportCsv(fin, date, null);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(DAILY_REPORT_CSV_HEADER.join(","));
    expect(r.rows).toBe(want.length);
    expect(lines.slice(1).map((l) => l.split(",")[1])).toEqual(want.map((e) => e.id));
    const first = (await dailyReports(fin, want[0].id, [date])).get(date)!;
    expect(lines[1].split(",").slice(4)).toEqual([first.payments, first.settlements, first.settlementsTied, first.settlementsSettled, first.exceptions, first.writeoffsAwaitingApproval].map(String));
    expect(lines.slice(1).every((l) => l.startsWith(`${date},`))).toBe(true);
    expect(r.fileName).toBe(`clearline-daily-report-${fin.orgSlug}-${date}.csv`);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "daily_report", date, entityId: null, counts: { rows: want.length }, sha256: r.sha256 });
    expect((await dailyReportCsv(fin, date, null)).sha256).toBe(r.sha256);
    // filtered to one entity, as the page with ?entity=
    const one = await dailyReportCsv(fin, date, want[0].id);
    expect(one.rows).toBe(1);
    expect(one.body.trimEnd().split("\r\n")[1]).toBe(lines[1]);
    expect(one.fileName).toBe(`clearline-daily-report-${fin.orgSlug}-${want[0].id}-${date}.csv`);
    // the Approver gets the same file
    expect((await dailyReportCsv(await ctx("approver@straits-demo.example", "sg"), date, null)).sha256).toBe(r.sha256);
  });
  it("an out-of-scope or unknown entity is Not found; a scoped member sees only their entity; a bad date is refused; Operations 403; the route needs a session", async () => {
    const { dailyReportCsv } = await import("../../src/server/daily-report-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/daily-report/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const shell = await merchantShell(fin);
    const date = [...new Set(shell.entities.flatMap((e) => e.days))].sort().at(-1)!;
    const scoped = { ...fin, entityScope: ["ENT-US-02"] };
    expect(await status(dailyReportCsv(scoped, date, "ENT-SG-01"))).toBe(404);
    expect(await status(dailyReportCsv(fin, date, "NO-SUCH-ENTITY"))).toBe(404);
    const s = await dailyReportCsv(scoped, date, null);
    expect(s.body.trimEnd().split("\r\n").slice(1).every((l) => l.split(",")[1] === "ENT-US-02")).toBe(true);
    expect(await status(dailyReportCsv(fin, "2026-13", null))).toBe(422);
    expect((await dailyReportCsv(await ctx("finance@dunehaven-demo.example", "ae"), date, null)).body).not.toMatch(/ENT-SG-01/);
    expect(await status(dailyReportCsv(await ctx("ops@straits-demo.example", "sg"), date, null))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/daily-report?date=${date}`));
    expect([401, 403]).toContain(res.status);
  });
});
