/**
 * B237 (mockup 02-transactions-dark sidebar "Transactions 1,281 · Invoices 964 · Wallets 6") against PostgreSQL 16:
 * the sidebar's counts are the same numbers the three lists put in their titles, for a full member and for an
 * entity-scoped one, and reading them changes nothing. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { merchantPaymentsPage, runReconciliation } from "../../src/server/merchant";
import { sidebarCounts } from "../../src/server/merchant-ui";
import { invoicesList } from "../../src/server/invoices";
import { walletsView } from "../../src/server/wallets";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext;
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `sc-${e}-${Date.now()}`);
  // fictional wallets: one listed in each entity and one removed, which the Wallets list does not count
  const org = seed.orgs.sg;
  await run(sql`insert into entity_wallets (org_id, entity_id, network, address, label, status, removed_at) values
    (${org}, 'ENT-SG-01', 'ethereum', '0x00000000000000000000000000000000000051a1', 'Treasury (fictional)', 'active', null),
    (${org}, 'ENT-SG-02', 'ethereum', '0x00000000000000000000000000000000000051b2', 'Collections (fictional)', 'active', null),
    (${org}, 'ENT-SG-02', 'ethereum', '0x00000000000000000000000000000000000051c3', 'Old (fictional)', 'removed', now())`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

const pageCounts = async (ctx: TenantContext) => ({
  transactions: (await merchantPaymentsPage(ctx, {}, { page: 1, pageSize: 100 })).total,
  invoices: (await invoicesList(ctx)).length,
  wallets: (await walletsView(ctx, Date.now())).rows.listed.length,
});

describe("sidebar counts", () => {
  it("are the numbers each list shows in its title", async () => {
    const c = await sidebarCounts(ops);
    expect(c).toEqual(await pageCounts(ops));
    expect(c!.transactions).toBeGreaterThan(0);
    expect(c!.invoices).toBeGreaterThanOrEqual(c!.transactions);
  });

  it("keep an entity-scoped member to their entities, and change nothing", async () => {
    const count = () => run(sql`select (select count(*) from audit_events) a, (select count(*) from entity_wallets) w`);
    const before = await count();
    const scoped = { ...ops, entityScope: ["ENT-SG-02"] };
    const [all, mine] = [await sidebarCounts(ops), await sidebarCounts(scoped)];
    expect(mine).toEqual(await pageCounts(scoped));
    expect(mine!.wallets).toBe(1);
    expect(all!.wallets).toBe(2);
    expect(mine!.invoices).toBeLessThan(all!.invoices);
    expect(await count()).toEqual(before);
  });
});
