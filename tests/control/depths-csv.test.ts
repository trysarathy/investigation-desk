/**
 * v4 M3b B166 against PostgreSQL 16: "Confirmation depth" "Export CSV" (Wallets and Settings > Confirmation depths).
 * Same seed as org-depths.test.ts. Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { depthsView } from "../../src/server/wallets";
import { setOrgDepth } from "../../src/server/org-depths";
import { DEPTHS_CSV_HEADER } from "../../src/lib/clearline/merchant/depths-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG = "sg"): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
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

describe("Confirmation depth Export CSV (B166)", () => {
  it("holds the card's rows in its order, uses the organisation's own depth, and is audited", async () => {
    const { depthsCsv } = await import("../../src/server/depths-csv");
    const fin = await ctx("finance@straits-demo.example");
    const shown = await depthsView(fin);
    expect(shown.length).toBeGreaterThan(0);
    const r = await depthsCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(DEPTHS_CSV_HEADER.join(","));
    expect(r.networks).toBe(shown.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(shown.map((d) => d.network));
    expect(lines.find((l) => l.startsWith("ethereum,"))!.split(",")[2]).toBe("12");
    expect(r.fileName).toMatch(/^clearline-confirmation-depths-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "confirmation_depths", counts: { networks: shown.length }, sha256: r.sha256 });
    expect((await depthsCsv(fin)).sha256).toBe(r.sha256); // the export's own audit row does not change the file

    const admin = await ctx("admin@straits-demo.example");
    await setOrgDepth(admin, { network: "ethereum", confirmations: 40, expectedRevision: 0 }, `depths-csv-${Date.now()}`);
    expect((await depthsCsv(fin)).body.split("\r\n").find((l) => l.startsWith("ethereum,"))!.split(",")[2]).toBe("40");
    // another organisation keeps its own depth
    expect((await depthsCsv(await ctx("finance@dunehaven-demo.example", "ae"))).body.split("\r\n").find((l) => l.startsWith("ethereum,"))!.split(",")[2]).toBe("12");
  });
  it("Operations is refused; the route needs a session", async () => {
    const { depthsCsv } = await import("../../src/server/depths-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/depths/route");
    expect(await status(depthsCsv(await ctx("ops@straits-demo.example")))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/depths"));
    expect([401, 403]).toContain(res.status);
  });
});
