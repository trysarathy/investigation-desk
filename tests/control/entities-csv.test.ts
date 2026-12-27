/**
 * v4 M3b B250 against PostgreSQL 16: Settings > Entities "Export CSV". Same seed as depths-csv.test.ts.
 * Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { merchantShell } from "../../src/server/merchant-ui";
import { ENTITIES_CSV_HEADER } from "../../src/lib/clearline/merchant/entities-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG = "sg"): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
/** One CSV line into cells ("…" quoting, "" for a quote), enough for these files. */
const cellsOf = (l: string) => [...l.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) => m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]);
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Settings > Entities Export CSV (B250)", () => {
  it("holds the table's rows in its order, only this organisation's, and is audited with counts and a hash", async () => {
    const { entitiesCsv } = await import("../../src/server/entities-csv");
    const fin = await ctx("finance@straits-demo.example");
    const shown = (await merchantShell(fin)).entities;
    expect(shown.length).toBeGreaterThan(1);
    const r = await entitiesCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(ENTITIES_CSV_HEADER.join(","));
    expect(r.entities).toBe(shown.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(shown.map((e) => e.id));
    for (const e of shown) {
      const cells = cellsOf(lines.find((l) => l.startsWith(`${e.id},`))!);
      expect(cells[1]).toBe(e.name);
      expect(cells[2]).toBe(e.currency);
      expect(cells[5]).toBe(String(e.utcOffsetMinutes));
      expect(cells[7]).toBe(String(e.months.length));
    }
    expect(r.fileName).toMatch(/^clearline-entities-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "entities", counts: { entities: shown.length }, sha256: r.sha256 });
    expect((await entitiesCsv(fin)).sha256).toBe(r.sha256); // the export's own audit row does not change the file

    // entity scope: a member limited to one entity exports only that one
    const one = shown[0].id;
    const scoped = await entitiesCsv({ ...fin, entityScope: [one] });
    expect(scoped.body.trimEnd().split("\r\n").slice(1).map((l) => l.split(",")[0])).toEqual([one]);
    // another organisation sees only its own
    const ae = await entitiesCsv(await ctx("finance@dunehaven-demo.example", "ae"));
    for (const e of shown) expect(ae.body).not.toContain(`${e.id},`);
  });
  it("Payment Operations is refused and the route needs a session", async () => {
    const { entitiesCsv } = await import("../../src/server/entities-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/entities/route");
    expect(await status(entitiesCsv(await ctx("ops@straits-demo.example")))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/entities"));
    expect([401, 403]).toContain(res.status);
  });
});
