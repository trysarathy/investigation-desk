/** v4 M3b: the Integrations read model against PostgreSQL 16: entity scope holds and reading writes nothing. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { integrationsView } from "../../src/server/integrations";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

let finance: TenantContext;
beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const email = "finance@straits-demo.example";
  finance = await resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("integrationsView", () => {
  it("lists the chains with stored transfers, both files and both ledgers, and writes nothing", async () => {
    const audits = async () => (await ownerDb().execute(sql`select count(*) from audit_events`)).rows;
    const before = await audits();
    const v = await integrationsView(finance);
    const nets = (await ownerDb().execute(sql`select distinct network from chain_transfers where org_id = ${finance.orgId} and source <> 'provider_export'`)).rows.map((r) => r.network);
    expect(nets.length).toBeGreaterThan(0);
    expect(v.sources.map((s) => s.key).sort()).toEqual([...nets, "provider", "bank"].sort());
    expect(v.ledgers.map((l) => l.provider)).toEqual(["xero", "qbo"]);
    expect(await audits()).toEqual(before);
  });
  it("a member with no matching entity sees no chain source, wallet or log row", async () => {
    const v = await integrationsView({ ...finance, entityScope: ["ENT-NONE"] });
    expect(v.sources.map((s) => s.key)).toEqual(["provider", "bank"]);
    expect(v.sources.every((s) => s.lastBlock === "–")).toBe(true);
    expect(v.log).toEqual([]);
  });
  it("shows how far the continuous reader is, to members who may see the wallet's entity", async () => {
    const db = ownerDb(), org = finance.orgId;
    const [e] = (await db.execute(sql`select id from merchant_entities where org_id = ${org} order by id limit 1`)).rows as { id: string }[];
    const [w] = (await db.execute(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${org}, ${e.id}, 'base', ${"0x" + "ab".repeat(20)}, 'Receipts, Base (fictional)') returning id`)).rows as { id: string }[];
    const base = async (ctx = finance) => (await integrationsView(ctx)).sources.find((x) => x.key === "base");
    expect(await base()).toMatchObject({ lastBlock: "–", lag: "–", status: "No transfers read yet" });
    await db.execute(sql`insert into chain_streams (org_id, entity_id, wallet_id, chain_id, version, start_block, cursor_block, final_block, head_block, checkpoints) values (${org}, ${e.id}, ${w.id}, 8453, 1, 1000, 1975, 999, 2000, '[]')`);
    await db.execute(sql`insert into chain_stream_tries (org_id, entity_id, wallet_id, chain_id, tried_at, next_try_at) values (${org}, ${e.id}, ${w.id}, 8453, now(), now() + interval '50 seconds')`);
    expect(await base()).toMatchObject({ lastBlock: "1,975", lag: "25 blocks", status: "Synced", tone: "ok" });
    await db.execute(sql`update chain_stream_tries set failures = 1, error = 'rate_limited'`);
    expect(await base()).toMatchObject({ lastBlock: "1,975", tone: "warn", status: expect.stringMatching(/^Rate-limited · retrying at/) });
    expect(await base({ ...finance, entityScope: ["ENT-NONE"] })).toBeUndefined();
  });
  it("refuses a role that may not read", async () => {
    await expect(integrationsView({ ...finance, role: "auditor" })).rejects.toMatchObject({ status: 403 });
  });
});
