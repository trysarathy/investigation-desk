/**
 * v4 M3b B161 against PostgreSQL 16: exception page > "Resolution requests" "Export CSV" (same seed as merchant-ui.test.ts).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { addExceptionNote, exceptionDetail, requestMerchantResolution } from "../../src/server/merchant-ui";
import { EXCEPTION_REQUESTS_CSV_HEADER } from "../../src/lib/clearline/merchant/exception-requests-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `er-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const EX = "EX-BK-24823"; // the seed's part payment (case 1)

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  const ev = (await addExceptionNote(ops, EX, { kind: "evidence", body: "Balance payment link issued (fictional)." }, key())).body as { id: string };
  await requestMerchantResolution(ops, { exceptionId: EX, note: "=HYPERLINK(\"x\") customer paid the balance (fictional).", evidenceIds: [ev.id] }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Exception resolution requests Export CSV (B161)", () => {
  it("holds the exception page's requests in its order, and is audited", async () => {
    const { exceptionRequestsCsv } = await import("../../src/server/exception-requests-csv");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const d = await exceptionDetail(fin, EX);
    expect(d.requests.length).toBeGreaterThan(0);
    const r = await exceptionRequestsCsv(fin, EX);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(EXCEPTION_REQUESTS_CSV_HEADER.join(","));
    expect(r.requests).toBe(d.requests.length);
    expect(lines.slice(1).map((l) => l.split(",")[1])).toEqual(d.requests.map((x) => `v${x.version}`));
    expect(lines.slice(1).every((l) => l.startsWith(`${EX},`))).toBe(true);
    expect(lines[1].split(",")[5]).toBe(d.requests[0].payloadSha256); // the full hash the screen shortens
    expect(r.fileName).toMatch(/^clearline-exception-requests-.+-EX-BK-24823\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "exception_requests", exceptionId: EX, counts: { requests: d.requests.length }, sha256: r.sha256 });
    expect((await exceptionRequestsCsv(fin, EX)).sha256).toBe(r.sha256); // the export's own audit row does not change the file
  });
  it("another merchant, an out-of-scope member and an unknown exception get Not found; Operations is refused; the route needs a session", async () => {
    const { exceptionRequestsCsv } = await import("../../src/server/exception-requests-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/exception-requests/route");
    const fin = await ctx("finance@straits-demo.example", "sg");
    expect(await status(exceptionRequestsCsv(await ctx("finance@dunehaven-demo.example", "ae"), EX))).toBe(404);
    expect(await status(exceptionRequestsCsv({ ...fin, entityScope: ["ENT-US-02"] }, EX))).toBe(404);
    expect(await status(exceptionRequestsCsv(fin, "EX-NO-SUCH"))).toBe(404);
    expect(await status(exceptionRequestsCsv(await ctx("ops@straits-demo.example", "sg"), EX))).toBe(403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/exception-requests?exception=${EX}`));
    expect([401, 403]).toContain(res.status);
  });
});
