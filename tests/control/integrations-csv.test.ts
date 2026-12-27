/**
 * v4 M3b B251 against PostgreSQL 16: Integrations "Data sources" and "Accounting systems" "Export CSV".
 * Same seed as integrations.test.ts. Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { integrationsView } from "../../src/server/integrations";
import { INTEGRATION_LEDGERS_CSV_HEADER, INTEGRATION_SOURCES_CSV_HEADER } from "../../src/lib/clearline/merchant/integrations-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Integrations Export CSV (B251)", () => {
  it("each file holds its table's rows in the screen's order, and is audited with counts and a hash", async () => {
    const { integrationsCsv } = await import("../../src/server/integrations-csv");
    const fin = await ctx("finance@straits-demo.example");
    const v = await integrationsView(fin);
    const src = await integrationsCsv(fin, "sources");
    const srcLines = src.body.trimEnd().split("\r\n");
    expect(srcLines[0]).toBe(INTEGRATION_SOURCES_CSV_HEADER.join(","));
    expect(src.rows).toBe(v.sources.length);
    expect(srcLines.slice(1).map((l) => l.split(",")[0])).toEqual(v.sources.map((r) => r.source));
    expect(src.fileName).toMatch(/^clearline-data-sources-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "integrations_sources", counts: { rows: v.sources.length }, sha256: src.sha256 });

    const led = await integrationsCsv(fin, "ledgers");
    const ledLines = led.body.trimEnd().split("\r\n");
    expect(ledLines[0]).toBe(INTEGRATION_LEDGERS_CSV_HEADER.join(","));
    expect(ledLines.slice(1).map((l) => l.split(",")[0])).toEqual(["Xero", "QuickBooks Online", "NetSuite"]);
    expect(ledLines.at(-1)).toContain("Not built yet");
    expect((await integrationsCsv(fin, "ledgers")).sha256).toBe(led.sha256); // the export's own audit row does not change the file
  });
  it("entity scope holds: a member scoped to no entity gets no chain rows", async () => {
    const { integrationsCsv } = await import("../../src/server/integrations-csv");
    const fin = await ctx("finance@straits-demo.example");
    const all = await integrationsCsv(fin, "sources");
    const none = await integrationsCsv({ ...fin, entityScope: ["ENT-NONE"] }, "sources");
    const shown = (await integrationsView({ ...fin, entityScope: ["ENT-NONE"] })).sources;
    expect(shown.map((r) => r.key)).toEqual(["provider", "bank"]);
    expect(none.body.trimEnd().split("\r\n").slice(1).map((l) => l.split(",")[0])).toEqual(shown.map((r) => r.source));
    expect(all.rows).toBeGreaterThan(none.rows);
  });
  it("Payment Operations is refused, the route needs a session and a table", async () => {
    const { integrationsCsv } = await import("../../src/server/integrations-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/integrations/route");
    expect(await status(integrationsCsv(await ctx("ops@straits-demo.example"), "sources"))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/integrations?table=sources"));
    expect([401, 403]).toContain(res.status);
  });
});
