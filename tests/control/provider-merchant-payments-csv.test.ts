/**
 * v4 M3b B158 against PostgreSQL 16: provider console > a merchant's payments "Export CSV" (same seed as
 * provider-console.test.ts). Only under the merchant Admin's full grant, this provider's merchants only, Provider Admin
 * and Provider Ops only. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { providerMerchantPayments, setProviderGrant } from "../../src/server/provider";
import { PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER } from "../../src/lib/clearline/merchant/provider-merchant-payments-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let other: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pmp-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug, provider: MERCHANT_SEED_ORGS.provider.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function denied(p: Promise<unknown>, status: number) {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(AccessDenied); expect((e as AccessDenied).status).toBe(status); return; }
  throw new Error(`expected AccessDenied ${status}`);
}
const exportedCount = async (orgId: string) => (await rows(sql`select count(*)::int as n from audit_events where org_id = ${orgId} and action = 'merchant_results_exported'`))[0].n as number;

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  other = await seedMerchantCases(ownerDb(), { password: PASSWORD, suffix: "-x" });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Provider merchant payments Export CSV (B158)", () => {
  it("refused without the merchant's full grant, and nothing is audited", async () => {
    const { providerMerchantPaymentsCsv } = await import("../../src/server/provider-merchant-payments-csv");
    const pv = await ctx("ops@northwind-pay.example", "provider");
    const before = await exportedCount(pv.orgId);
    await denied(providerMerchantPaymentsCsv(pv, seed.orgs.sg), 403);
    await denied(providerMerchantPaymentsCsv(pv, other.orgs.sg), 404);
    await denied(providerMerchantPaymentsCsv(pv, "not-a-uuid"), 404);
    expect(await exportedCount(pv.orgId)).toBe(before);
  });
  it("under the full grant holds the screen's rows in its order, nothing more, and is audited with the merchant id", async () => {
    const { providerMerchantPaymentsCsv } = await import("../../src/server/provider-merchant-payments-csv");
    await setProviderGrant(await ctx("admin@straits-demo.example", "sg"), { scope: "full" }, key());
    const pv = await ctx("ops@northwind-pay.example", "provider");
    const v = await providerMerchantPayments(pv, seed.orgs.sg);
    const r = await providerMerchantPaymentsCsv(pv, seed.orgs.sg);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(PROVIDER_MERCHANT_PAYMENTS_CSV_HEADER.join(","));
    expect(r.rows).toBe(46);
    expect(lines).toHaveLength(1 + v.payments.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(v.payments.map((p) => p.orderId));
    expect(lines.slice(1).filter((l) => l.endsWith(",yes"))).toHaveLength(v.payments.filter((p) => p.settled).length);
    expect(r.body).not.toContain(seed.orgs.sg);
    expect(r.fileName).toBe("clearline-merchant-payments-straits-demo-group.csv");
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${pv.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(pv.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "provider_merchant_payments", merchantOrgId: seed.orgs.sg, counts: { rows: 46 }, sha256: r.sha256 });
  });
  it("Provider Admin may export; another merchant without a grant stays refused; merchant members are refused; the route needs a session", async () => {
    const { providerMerchantPaymentsCsv } = await import("../../src/server/provider-merchant-payments-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/provider-merchant-payments/[id]/route");
    const admin = await ctx("admin@northwind-pay.example", "provider");
    expect((await providerMerchantPaymentsCsv(admin, seed.orgs.sg)).rows).toBe(46);
    await denied(providerMerchantPaymentsCsv(admin, seed.orgs.ae), 403);
    for (const email of ["admin@straits-demo.example", "finance@straits-demo.example"]) await denied(providerMerchantPaymentsCsv(await ctx(email, "sg"), seed.orgs.sg), 403);
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/provider-merchant-payments/${seed.orgs.sg}`), { params: Promise.resolve({ id: seed.orgs.sg }) });
    expect([401, 403]).toContain(res.status);
  });
  it("taking the grant back takes the file back", async () => {
    const { providerMerchantPaymentsCsv } = await import("../../src/server/provider-merchant-payments-csv");
    await setProviderGrant(await ctx("admin@straits-demo.example", "sg"), { scope: "aggregates" }, key());
    await denied(providerMerchantPaymentsCsv(await ctx("ops@northwind-pay.example", "provider"), seed.orgs.sg), 403);
  });
});
