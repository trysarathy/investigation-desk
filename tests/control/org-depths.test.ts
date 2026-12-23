/**
 * v4 Settings > Confirmation depths (B134, migration 0137): an Admin with every entity raises a network's depth for the
 * organisation; every reader of networkConfigOf uses it. Against PostgreSQL 16: the database refuses a non-Admin, a
 * depth below the network's minimum and a skipped revision; another organisation is unchanged. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { networkConfigOf } from "../../src/server/network-config";
import { depthSettings, setOrgDepth } from "../../src/server/org-depths";
import { depthsView } from "../../src/server/wallets";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext, admin: TenantContext, otherOrg: TenantContext;
let n = 0;
const key = () => `depth-${++n}-${Date.now()}`;
const dbError = (p: Promise<unknown>) => p.then(() => "no error", (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? String(e));
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const depthOf = (ctx: TenantContext, network: string) =>
  withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => (await networkConfigOf(tx, ctx.orgId)).find((x) => x.network === network)?.confirmationsRequired);

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const as = (email: string, slug: string) => resolveTenant({ userId: seed.users[email], name: email, email }, slug);
  ops = await as("ops@straits-demo.example", MERCHANT_SEED_ORGS.sg.slug);
  admin = await as("admin@straits-demo.example", MERCHANT_SEED_ORGS.sg.slug);
  otherOrg = await as("ops@dunehaven-demo.example", MERCHANT_SEED_ORGS.ae.slug);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("an organisation's own confirmation depth", () => {
  it("starts at each network's minimum", async () => {
    expect(await depthOf(ops, "ethereum")).toBe(12);
    const s = await depthSettings(ops);
    expect(s.find((d) => d.network === "ethereum")).toMatchObject({ floor: 12, own: null, revision: 0, enabled: true });
  });

  it("an Admin raises it; the engine's one read point, the Settings table and the audit log all show it", async () => {
    const r = await setOrgDepth(admin, { network: "ethereum", confirmations: 40, expectedRevision: 0 }, key());
    expect(r.body).toMatchObject({ network: "ethereum", confirmations: 40, revision: 1 });
    expect(await depthOf(ops, "ethereum")).toBe(40);
    expect((await depthsView(ops)).find((d) => d.network === "ethereum")?.floor).toBe("40 blocks");
    const [ev] = await run(sql`select actor_user_id, summary, details from audit_events where org_id = ${seed.orgs.sg} and action = 'confirmation_depth_set' order by seq desc limit 1`);
    expect(ev.actor_user_id).toBe(admin.userId);
    expect(String(ev.summary)).toMatch(/Ethereum: 40 blocks \(minimum 12\)/);
    // the same key replays, a stale revision is refused
    const again = await setOrgDepth(admin, { network: "ethereum", confirmations: 40, expectedRevision: 0 }, `depth-replay-${Date.now()}`).catch((e: Error) => e);
    expect(String(again)).toMatch(/changed this depth/);
    await setOrgDepth(admin, { network: "ethereum", confirmations: 12, expectedRevision: 1 }, key());
    expect(await depthOf(ops, "ethereum")).toBe(12);
    expect((await depthSettings(ops)).find((d) => d.network === "ethereum")).toMatchObject({ own: 12, revision: 2 });
  });

  it("another organisation is not changed", async () => {
    await setOrgDepth(admin, { network: "tron", confirmations: 50, expectedRevision: 0 }, key());
    expect(await depthOf(admin, "tron")).toBe(50);
    expect(await depthOf(otherOrg, "tron")).toBe(19);
    expect((await depthSettings(otherOrg)).find((d) => d.network === "tron")?.own).toBeNull();
  });

  it("only an Admin may change it, in the app and in the database", async () => {
    await expect(setOrgDepth(ops, { network: "ethereum", confirmations: 30, expectedRevision: 2 }, key())).rejects.toThrow(/does not allow/);
    expect(await dbError(withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) =>
      tx.execute(sql`insert into org_network_depth (org_id, network, confirmations_required, updated_by_user_id) values (${ops.orgId}, 'polygon', 200, ${ops.userId})`))))
      .toMatch(/row-level security/);
    expect(await depthOf(ops, "ethereum")).toBe(12);
  });

  it("a depth below the network's minimum is refused by the app and by the database", async () => {
    await expect(setOrgDepth(admin, { network: "ethereum", confirmations: 11, expectedRevision: 2 }, key())).rejects.toThrow(/at least 12 blocks/);
    expect(await dbError(withTenant({ userId: admin.userId, orgId: admin.orgId }, (tx) =>
      tx.execute(sql`update org_network_depth set confirmations_required = 3, revision = revision + 1, updated_by_user_id = ${admin.userId} where network = 'ethereum'`))))
      .toMatch(/only ever raised/);
    expect(await dbError(withTenant({ userId: admin.userId, orgId: admin.orgId }, (tx) =>
      tx.execute(sql`update org_network_depth set confirmations_required = 60, revision = revision + 5, updated_by_user_id = ${admin.userId} where network = 'ethereum'`))))
      .toMatch(/one revision at a time/);
    expect(await dbError(withTenant({ userId: admin.userId, orgId: admin.orgId }, (tx) => tx.execute(sql`delete from org_network_depth where network = 'ethereum'`))))
      .toMatch(/permission denied/);
    expect(await depthOf(ops, "ethereum")).toBe(12);
  });

  it("an unknown network is refused in plain words", async () => {
    await expect(setOrgDepth(admin, { network: "dogechain", confirmations: 40, expectedRevision: 0 }, key())).rejects.toThrow(/does not read that network/);
  });
});
