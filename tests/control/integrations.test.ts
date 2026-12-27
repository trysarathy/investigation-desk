/** v4 M3b: the Integrations read model against PostgreSQL 16: entity scope holds and reading writes nothing. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { integrationsView } from "../../src/server/integrations";
import { importOffchainCsv } from "../../src/server/offchain-transfers";
import { syncLogCsv } from "../../src/server/exports";
import { GET as exportSyncLog } from "../../src/app/api/control/merchant/exports/sync-log/route";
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
  it("lists the chains with stored transfers, both files, both ledgers and the NetSuite row (B248), and writes nothing", async () => {
    const audits = async () => (await ownerDb().execute(sql`select count(*) from audit_events`)).rows;
    const before = await audits();
    const v = await integrationsView(finance);
    const nets = (await ownerDb().execute(sql`select distinct network from chain_transfers where org_id = ${finance.orgId} and source <> 'provider_export'`)).rows.map((r) => r.network);
    expect(nets.length).toBeGreaterThan(0);
    expect(v.sources.map((s) => s.key).sort()).toEqual([...nets, "provider", "bank"].sort());
    expect(v.ledgers.map((l) => l.provider)).toEqual(["xero", "qbo", "netsuite"]);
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
  it("Export CSV (B142) holds the screen's sync log rows in its order, scoped like the screen, and is audited", async () => {
    const v = await integrationsView(finance);
    const r = await syncLogCsv(finance);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("time_utc,direction,system,what,result,detail");
    // a sample organisation holds no uploads (check_upload), so the row content is covered by tests/sync-log-csv.test.ts
    expect(r.rows).toBe(v.log.length);
    expect(lines.length - 1).toBe(v.log.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(v.log.map((x) => x.at));
    const [rec] = (await ownerDb().execute(sql`select actor_user_id, details from audit_events where org_id = ${finance.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`)).rows as { actor_user_id: string; details: Record<string, unknown> }[];
    expect(rec.actor_user_id).toBe(finance.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "sync_log", counts: { rows: v.log.length }, sha256: r.sha256 });
    const none = await syncLogCsv({ ...finance, entityScope: ["ENT-NONE"] });
    expect(none.body).toBe("time_utc,direction,system,what,result,detail\r\n");
  });
  it("Export CSV is refused to a role without exports, and the route needs a session", async () => {
    await expect(syncLogCsv({ ...finance, role: "viewer" })).rejects.toMatchObject({ status: 403 });
    const res = await exportSyncLog(new Request("http://127.0.0.1/api/control/merchant/exports/sync-log"));
    expect([401, 403]).toContain(res.status);
  });
  it("refuses a role that may not read", async () => {
    await expect(integrationsView({ ...finance, role: "auditor" })).rejects.toMatchObject({ status: 403 });
  });
  it("B246: a stored custodian or exchange file is a data source and one log row per file, inside the entity scope", async () => {
    const none = await integrationsView(finance);
    expect(none.sources.some((x) => x.key === "custodian" || x.key === "exchange")).toBe(false);
    const file = (id: string) => `id,vault,direction,asset,amount,time\n${id}-a,Vault 1,in,USDC,10,2026-11-03T09:15:00Z\n${id}-b,Vault 1,out,USDC,2.5,2026-11-04T09:15:00Z`;
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 1 (fictional)", csv: file("c1") }, `integ-off-1-${Date.now()}`);
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 1 (fictional)", csv: "id,vault,direction,asset,amount,time\nc2-a,Vault 1,in,USDC,1,2026-11-05T09:15:00Z" }, `integ-off-2-${Date.now()}`);
    const v = await integrationsView(finance);
    const src = v.sources.find((x) => x.key === "custodian");
    expect(src).toMatchObject({ source: "Custodian file", tone: "ok", status: expect.stringMatching(/^Newest upload \d{4}-\d{2}-\d{2}$/) });
    expect(v.sources.some((x) => x.key === "exchange")).toBe(false);
    const rows = v.log.filter((r) => r.id.startsWith("offchain:"));
    expect(rows.map((r) => [r.direction, r.system, r.what, r.result, r.detail, r.href]).sort()).toEqual([
      ["In", "Custodian file", "Custody vault 1 (fictional)", "Stored", "1 movement", "/control/merchant/wallets?tab=custodian"],
      ["In", "Custodian file", "Custody vault 1 (fictional)", "Stored", "2 movements", "/control/merchant/wallets?tab=custodian"],
    ]);
    const out = await integrationsView({ ...finance, entityScope: ["ENT-NONE"] });
    expect(out.sources.some((x) => x.key === "custodian")).toBe(false);
    expect(out.log).toEqual([]);
  });
});
