/**
 * v4 P3 (B100) against PostgreSQL 16: an exchange rate is recorded only after a second person approves the exact version,
 * and then values that day's payments. Fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { decideMerchantApproval, listMerchantApprovals } from "../../src/server/merchant-ui";
import { RATES_SHOWN, proposeRate, ratesView } from "../../src/server/rates";
import { reconciliationWorkbench } from "../../src/server/workbench";
import { USDT, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

const ENT = "ENT-SG-01", WALLET = "TFictionaLTreasuryNotARea111111111";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext, approver: TenantContext, viewer: TenantContext, n = 0;
const key = () => `rate-key-${++n}-${Date.now()}`;
const ctx = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const own = (q: ReturnType<typeof sql>) => ownerDb().execute(q);
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (e instanceof RequestRefused) return e.code; if (e instanceof AccessDenied) return `ACCESS_${e.status}`; throw e; } return "allowed"; };
const input = (o: object = {}) => ({ entityId: ENT, symbol: "USDT", currency: "SGD", rate: "1.34", date: "2026-11-10", time: "00:00", source: "Fictional Bank, closing price", ...o });
const decide = (r: { requestId: string; payloadSha256: string }, who = approver, decision: "approve" | "reject" = "approve") => decideMerchantApproval(who, r.requestId, { decision, reason: "Checked against the bank's page.", payloadSha256: r.payloadSha256 }, key());
const recorded = async () => (await own(sql`select pair, rate::text rate, entity_id e, source from fx_rates where org_id = ${seed.orgs.sg} and source like 'Fictional Bank%' order by observed_at`)).rows;

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  ops = await ctx("ops@straits-demo.example"); approver = await ctx("approver@straits-demo.example"); viewer = { ...ops, role: "viewer" };
  await own(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${ENT}, 'tron', ${WALLET}, 'Fictional treasury')`);
  const x = transfer(USDT, "RATE-A", WALLET, walletAddress("tron", "FICT_RATE_CUST"), "500", "2026-11-10T02:00:00.000Z", 9_400_000);
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, ENT, { transfers: [x] }, { chainSource: "seed_fictional" }));
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("recording an exchange rate", () => {
  const value = async () => (await reconciliationWorkbench(ops)).payments.find((p) => p.txHash.includes("RATE-A"))!.creditedMinor;

  it("is used only once a different person approves it, and then values that day's payments", async () => {
    expect(await value()).toBeNull();
    const r = (await proposeRate(ops, input(), key())).body;
    expect((await ratesView(ops)).waiting).toMatchObject([{ pair: "USDT/SGD", rate: "1.34", observedAt: "2026-11-09T16:00:00.000Z" }]);
    expect((await listMerchantApprovals(approver)).requests.find((q) => q.id === r.requestId)).toMatchObject({ kind: "merchant_rate", status: "pending" });
    expect([await value(), await recorded()]).toEqual([null, []]);
    expect(await code(decide(r, ops))).toBe("ACCESS_403");
    expect(await code(decide(r, { ...ops, role: "approver" }))).toBe("MAKER_CANNOT_APPROVE");
    expect(await code(decide({ ...r, payloadSha256: "0".repeat(64) }))).toBe("VERSION_MISMATCH");
    await decide(r);
    expect(await recorded()).toMatchObject([{ pair: "USDT/SGD", e: ENT }]);
    expect(await value()).toBe("67000");
    expect((await own(sql`select action, actor_user_id u from audit_events where org_id = ${seed.orgs.sg} and action like 'merchant_rate_%' order by seq`)).rows).toEqual([{ action: "merchant_rate_requested", u: ops.userId }, { action: "merchant_rate_approved", u: approver.userId }]);
  });

  it("is never changed: a second rate for the same moment is refused, also when it was asked for first", async () => {
    expect(await code(proposeRate(ops, input({ rate: "1.36", source: "Another fictional source" }), key()))).toBe("RATE_EXISTS");
    const first = (await proposeRate(ops, input({ date: "2026-11-11" }), key())).body, second = (await proposeRate(ops, input({ date: "2026-11-11", rate: "1.35" }), key())).body;
    expect(second.version).toBe(2);
    expect(await code(decide(first))).toBe("REQUEST_CLOSED"); // the newer version replaced it
    await own(sql`insert into fx_rates (org_id, entity_id, pair, rate, source, observed_at) values (${seed.orgs.sg}, ${ENT}, 'USDT/SGD', 1.33, 'Fictional Rate Desk', '2026-11-10T16:00:00Z')`);
    expect(await code(decide(second))).toBe("RATE_EXISTS");
    await decide(second, approver, "reject");
    expect(await recorded()).toHaveLength(1);
  });

  it("is refused for a viewer, an unknown token, and an entity outside the member's scope, in the service and in the database", async () => {
    expect(await code(proposeRate(viewer, input({ date: "2026-11-12" }), key()))).toBe("ACCESS_403");
    expect(await code(proposeRate(ops, input({ symbol: "DOGE" }), key()))).toBe("RATE_TOKEN");
    expect(await code(proposeRate({ ...ops, entityScope: ["ENT-SG-02"] }, input({ date: "2026-11-12" }), key()))).toBe("ACCESS_404");
    const r = (await proposeRate(ops, input({ date: "2026-11-13" }), key())).body;
    const sees = () => withTenant({ userId: approver.userId, orgId: approver.orgId }, async (tx) => (await tx.execute(sql`select 1 from approval_requests where id = ${r.requestId}`)).rows.length, { read: true });
    expect(await sees()).toBe(1);
    await own(sql`update organization_memberships set entity_scoped = true where org_id = ${seed.orgs.sg} and user_id = ${approver.userId}`);
    expect(await sees()).toBe(0);
    await own(sql`insert into membership_entity_scopes (org_id, user_id, entity_id) values (${seed.orgs.sg}, ${approver.userId}, ${ENT})`);
    expect(await sees()).toBe(1);
  });
});

describe("recorded rates list (B378)", () => {
  it("lists the newest 500, says how many there are in all, and gives every one to Export CSV", async () => {
    await own(sql`insert into fx_rates (org_id, entity_id, pair, rate, source, observed_at)
      select ${seed.orgs.sg}, ${ENT}, 'USDC/SGD', 1.3, 'Fictional cap test', timestamptz '2026-12-01T00:00:00Z' + make_interval(mins => g) from generate_series(1, 501) g`);
    try {
      const all = (await own(sql`select count(*)::int n from fx_rates where org_id = ${seed.orgs.sg}`)).rows[0].n as number;
      const v = await ratesView(ops);
      expect([v.recorded.length, v.limit, v.total]).toEqual([RATES_SHOWN, RATES_SHOWN, all]);
      expect(v.recorded[0]).toMatchObject({ pair: "USDC/SGD", observedAt: "2026-12-01T08:21:00.000Z" }); // the newest first
      expect((await ratesView(ops, { all: true })).recorded).toHaveLength(all);
      // a member limited to another entity sees none of these, in the query as in the database
      const other = await ratesView({ ...ops, entityScope: ["ENT-SG-02"] });
      expect(other.recorded.filter((r) => r.entityId === ENT)).toEqual([]);
      expect(other.total).toBe(other.recorded.length);
    } finally {
      await own(sql`delete from fx_rates where org_id = ${seed.orgs.sg} and source = 'Fictional cap test'`);
    }
  });
});
