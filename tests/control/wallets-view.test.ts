/**
 * v4 M3b: the Wallets screen's read model against PostgreSQL 16: listed and removed wallets, entity
 * scope, who may change the list, and reading changes nothing. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { walletAdmin, walletsView } from "../../src/server/wallets";
import { USDT, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";
import { tron } from "./upload-scenarios";

const NOW = Date.parse("2026-11-26T00:00:00Z");
const MINE = tron(77), OLD = tron(78), SENDER = walletAddress("tron", "FICT_WV_SENDER");
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext;

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const org = seed.orgs.sg;
  await ownerDb().transaction((tx) => writeIngested(tx, org, "ENT-SG-01", { transfers: [transfer(USDT, "WV-1", MINE, SENDER, "250.00", "2026-11-24T02:05:00.000Z", 9_100_001)] }, { chainSource: "seed_fictional" }));
  await ownerDb().execute(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${org}, 'ENT-SG-01', 'tron', ${MINE}, 'Treasury – Tron (fictional)')`);
  await ownerDb().execute(sql`insert into entity_wallets (org_id, entity_id, network, address, label, status, removed_at) values (${org}, 'ENT-SG-01', 'tron', ${OLD}, 'Old (fictional)', 'removed', now())`);
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("walletsView", () => {
  it("shows a listed wallet's on-chain transfers and leaves it out of the deposit addresses", async () => {
    const { rows } = await walletsView(ops, NOW);
    expect(rows.listed).toMatchObject([{ label: "Treasury – Tron (fictional)", address: MINE, transfers30d: 1, transfersAll: 1, amounts30d: [{ symbol: "USDT", amount: "250.00" }], status: "Recorded, not live" }]);
    expect(rows.removed.map((r) => r.address)).toEqual([OLD]);
    expect(rows.deposit.length).toBeGreaterThan(0);
    expect(rows.deposit.map((r) => r.address)).not.toContain(MINE);
    expect(rows.counterparty.map((r) => r.address)).toContain(SENDER);
  });

  it("keeps a scoped member to their entities, and changes nothing", async () => {
    const count = async () => (await ownerDb().execute(sql`select (select count(*) from audit_events) a, (select count(*) from entity_wallets) w`)).rows;
    const before = await count();
    const { rows } = await walletsView({ ...ops, entityScope: ["ENT-SG-02"] }, NOW);
    expect([...rows.listed, ...rows.removed]).toEqual([]);
    expect([...rows.deposit, ...rows.counterparty].filter((r) => r.entityId !== "ENT-SG-02")).toEqual([]);
    expect(await count()).toEqual(before);
  });

  it("offers the wallet forms to an unscoped Admin only", async () => {
    expect(await walletAdmin(ops)).toBe("read_only");
    expect(await walletAdmin({ ...ops, role: "admin", entityScope: ["ENT-SG-01"] })).toBe("read_only");
  });
});
