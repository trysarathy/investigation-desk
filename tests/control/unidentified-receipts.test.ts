/**
 * B-05 against PostgreSQL 16: a final transfer to a known deposit address that no provider record claims is stored as
 * one "unidentified receipt" exception (owner Treasury, no order) and stays one row across runs; it is listed with the
 * open exceptions and never touches the order's match record. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { exceptionsQueue, runReconciliation, updateMerchantPolicy } from "../../src/server/merchant";
import { USDT, depositAddress, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `ur-key-${++n}-${Date.now()}`;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const EX_ID = "EX-UR-tron-fict_tron_tx_UR-CTL-0";

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  // an extra final USDT transfer to BK-24817's deposit address; no provider record names it
  const extra = transfer(USDT, "UR-CTL", depositAddress(USDT, "BK-24817"), walletAddress("tron", "FICT_UR_CTL_SENDER"), "12.34", "2026-11-24T02:05:00.000Z", 9_100_000);
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, "ENT-SG-01", { transfers: [extra] }, { chainSource: "seed_fictional" }));
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("unidentified receipts (B-05)", () => {
  it("a run stores one Treasury exception for the unclaimed transfer, and a second run does not add another", async () => {
    const ops = await ctx("ops@straits-demo.example");
    const ur = () => rows(sql`select id, order_id, owner_role, entity_id, status, reason from recon_exceptions where org_id = ${seed.orgs.sg} and id like 'EX-UR-%'`);
    expect((await runReconciliation(ops, "ENT-SG-01", key())).body.status).toBe("changed");
    const first = await ur();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ id: EX_ID, order_id: null, owner_role: "Treasury", entity_id: "ENT-SG-01", status: "open" });
    expect(String(first[0].reason)).toContain("12.34 USDT");
    // a changed run (new policy revision) re-decides everything and upserts the same exception
    const admin = await ctx("admin@straits-demo.example");
    const rev = Number((await rows(sql`select revision from merchant_policy where org_id = ${seed.orgs.sg} and entity_id = 'ENT-SG-01'`))[0].revision);
    await updateMerchantPolicy(admin, "ENT-SG-01", { toleranceBps: 51 }, rev, key());
    expect((await runReconciliation(ops, "ENT-SG-01", key())).body.status).toBe("changed");
    expect(await ur()).toEqual(first);
    // listed where people work the open exceptions, owned by Treasury
    const q = await exceptionsQueue(ops);
    expect(q.exceptions.filter((e) => e.id === EX_ID).map((e) => [e.owner, e.orderId])).toEqual([["Treasury", null]]);
  });
});
