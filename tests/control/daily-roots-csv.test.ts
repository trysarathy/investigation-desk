/**
 * v4 M3b B261 against PostgreSQL 16: Evidence > "Tamper-evident records" "Export CSV" (the daily Merkle roots).
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { ensureDailyRoot, utcDay } from "../../src/server/integrity/roots";
import { integrityStatus } from "../../src/server/integrity/status";
import { publishedKeys, VERIFIERS } from "../../src/server/integrity/signing";
import { checkSignature } from "../../src/lib/clearline/integrity/algorithms";
import { fromHex, utf8 } from "../../src/lib/clearline/integrity/bytes";
import { parseCsv } from "../../src/lib/csv/parse";
import { DAILY_ROOTS_CSV_HEADER } from "../../src/lib/clearline/integrity/daily-roots-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `dr-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const savedKey = process.env.CLEARLINE_PACK_SIGNING_KEY;

beforeAll(async () => {
  delete process.env.CLEARLINE_PACK_SIGNING_KEY;
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  await runReconciliation(await ctx("ops@straits-demo.example", "sg"), "ENT-SG-01", key());
  const fin = await ctx("finance@straits-demo.example", "sg");
  const today = utcDay(new Date());
  // one UNSIGNED root, then the same leaves under a signing key (a second row: roots are stored per key)
  await withTenant({ userId: fin.userId, orgId: fin.orgId }, (tx) => ensureDailyRoot(tx, fin.orgId, today, "on_demand"));
  process.env.CLEARLINE_PACK_SIGNING_KEY = String(generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }));
  await withTenant({ userId: fin.userId, orgId: fin.orgId }, (tx) => ensureDailyRoot(tx, fin.orgId, today, "on_demand"));
});
afterAll(async () => {
  if (savedKey === undefined) delete process.env.CLEARLINE_PACK_SIGNING_KEY; else process.env.CLEARLINE_PACK_SIGNING_KEY = savedKey;
  await closeDatabase(); await closeOwner();
});

describe("Daily roots Export CSV (B261)", () => {
  it("holds the roots the Evidence page lists, in its order, each signature checkable from the file, and is audited", async () => {
    const { dailyRootsCsv } = await import("../../src/server/exports");
    const fin = await ctx("finance@straits-demo.example", "sg");
    const shown = (await integrityStatus(fin)).roots;
    expect(shown.length).toBe(2);
    const r = await dailyRootsCsv(fin);
    const parsed = parseCsv(r.body);
    expect(parsed.fileErrors).toEqual([]); expect(parsed.recordErrors).toEqual([]);
    const head = parsed.header, lines = parsed.records.map((x) => x.cells);
    expect(head).toEqual([...DAILY_ROOTS_CSV_HEADER]);
    expect(r.rows).toBe(shown.length);
    expect(lines.map((l) => [l[0], Number(l[1]), l[2], l[3], l[4]])).toEqual(shown.map((x) => [x.day, x.leafCount, x.root, x.signed ? "Signed" : "UNSIGNED", x.keyId]));
    const signed = lines.find((l) => l[3] === "Signed")!, unsigned = lines.find((l) => l[3] === "UNSIGNED")!;
    expect(checkSignature(signed[5], signed[4], utf8(signed[11]), fromHex(signed[6]), publishedKeys(), VERIFIERS)).toBe("valid");
    expect(unsigned.slice(4, 7)).toEqual(["unsigned", "", ""]);
    const [stored] = await rows(sql`select statement from daily_merkle_roots where org_id = ${fin.orgId} and key_id = ${signed[4]}`);
    expect(signed[11]).toBe(stored.statement);
    expect(r.fileName).toMatch(/^clearline-daily-roots-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "daily_roots", counts: { rows: 2 }, sha256: r.sha256 });
    // read only: exporting seals no new root
    expect((await rows(sql`select count(*)::int as n from daily_merkle_roots where org_id = ${fin.orgId}`))[0].n).toBe(2);
  });
  it("another merchant sees only its own roots; Operations is refused; the route needs a session", async () => {
    const { dailyRootsCsv } = await import("../../src/server/exports");
    const { GET } = await import("../../src/app/api/control/merchant/exports/daily-roots/route");
    const sgRoots = (await rows(sql`select root from daily_merkle_roots where org_id = ${(await ctx("finance@straits-demo.example", "sg")).orgId}`)).map((x) => String(x.root));
    const other = await dailyRootsCsv(await ctx("finance@dunehaven-demo.example", "ae"));
    for (const root of sgRoots) expect(other.body).not.toContain(root);
    expect(await status(dailyRootsCsv(await ctx("ops@straits-demo.example", "sg")))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/daily-roots"));
    expect([401, 403]).toContain(res.status);
  });
});
