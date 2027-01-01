/**
 * v4 M1 (B239, drizzle/0147): a custodian's or exchange's transaction-history CSV is stored exactly, once, by the people
 * who upload files, inside their entity scope. Against PostgreSQL 16: the database itself refuses an Admin, a write
 * outside the scope, a change to a stored row and a read from another organisation. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { createUser, grantMembership } from "../../src/server/admin";
import { importOffchainCsv, offchainCountInScope, offchainLinesInScope, offchainTransfersInScope, offchainTransfersOf } from "../../src/server/offchain-transfers";
import { offchainListCsv } from "../../src/server/exports";
import { monthEndPackFile, monthEndPackModel } from "../../src/server/month-end-pack";
import { overviewView } from "../../src/server/overview";

const SLUG = MERCHANT_SEED_ORGS.sg.slug;
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let finance: TenantContext, ops: TenantContext, admin: TenantContext, approver: TenantContext, scoped: TenantContext;
let n = 0;
const key = () => `offchain-${++n}-${Date.now()}`;
const dbError = (p: Promise<unknown>) => p.then(() => "no error", (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? String(e));
const status = (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number }) => e.status ?? -1);
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

const FILE = [
  "id,vault,direction,asset,amount,network,tx hash,counterparty,time",
  "cv-1,Vault 3,deposit,USDC,9007199254.740993,ethereum,0xabc,0xfeed,2026-11-03T09:15:00Z",
  "cv-2,Vault 3,withdrawal,USDT,12.5,tron,,TXYZ,2026-11-04T10:00:00Z",
  "cv-3,Vault 3,in,USDC,1,,,,2026-11-05T00:00:00+08:00",
].join("\n");

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const as = (email: string) => resolveTenant({ userId: seed.users[email] ?? ids[email], name: email, email }, SLUG);
  const ids: Record<string, string> = {};
  ids["finance-02@straits-demo.example"] = await createUser(ownerDb(), { email: "finance-02@straits-demo.example", name: "finance-02 (fictional)", password: PASSWORD });
  await grantMembership(ownerDb(), { orgSlug: SLUG, email: "finance-02@straits-demo.example", role: "finance", entities: ["ENT-SG-02"] });
  [finance, ops, admin, approver, scoped] = await Promise.all(["finance@straits-demo.example", "ops@straits-demo.example", "admin@straits-demo.example",
    "approver@straits-demo.example", "finance-02@straits-demo.example"].map(as));
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("custodian and exchange files", () => {
  it("are stored exactly: base units beyond 2^53, direction, network, the file's own line", async () => {
    const r = await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 3 (fictional)", csv: FILE }, key());
    expect(r.body).toMatchObject({ stored: 3, alreadyStored: 0 });
    const rows = await offchainTransfersOf(finance, "ENT-SG-01");
    const one = rows.find((x) => x.externalId === "cv-1")!;
    expect(one).toMatchObject({ direction: "in", symbol: "USDC", decimals: 6, amountBaseUnits: "9007199254740993", network: "ethereum", txHash: "0xabc" });
    expect(rows.find((x) => x.externalId === "cv-2")).toMatchObject({ direction: "out", amountBaseUnits: "12500000", network: "tron" });
    expect(rows.find((x) => x.externalId === "cv-3")).toMatchObject({ network: null, occurredAt: "2026-11-04T16:00:00.000Z" });
    const [audit] = await run(sql`select summary from audit_events where org_id = ${seed.orgs.sg} and action = 'offchain_import' order by at desc limit 1`);
    expect(audit.summary).toBe("Custodian file from Custody vault 3 (fictional): 3 movements stored");
  });

  it("store a movement once: the same file again (a new request) stores nothing new and changes nothing", async () => {
    const r = await importOffchainCsv(ops, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 3 (fictional)", csv: FILE }, key());
    expect(r.body).toMatchObject({ stored: 0, alreadyStored: 3 });
    const [row] = await run(sql`select imported_by from offchain_transfers where org_id = ${seed.orgs.sg} and external_id = 'cv-1'`);
    expect(row.imported_by).toBe(finance.userId);
  });

  it("refuse the whole file when one line is wrong, naming the line", async () => {
    const bad = `${FILE}\ncv-9,Vault 3,in,USDC,"1,000",,,,2026-11-06T00:00:00Z`;
    const e = await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "exchange", source: "Exchange A (fictional)", csv: bad }, key()).catch((x) => x);
    expect(String(e.message)).toMatch(/^Nothing was stored\. Line 5: amount "1,000"/);
    expect(await run(sql`select 1 from offchain_transfers where org_id = ${seed.orgs.sg} and source = 'Exchange A (fictional)'`)).toHaveLength(0);
  });

  it("are imported only by Finance or Payment Operations; an Admin or Approver is refused, by the server and by the database", async () => {
    for (const c of [admin, approver]) expect(await status(importOffchainCsv(c, { entityId: "ENT-SG-01", kind: "custodian", source: "X", csv: FILE }, key()))).toBe(403);
    const direct = withTenant({ userId: admin.userId, orgId: admin.orgId }, (tx) => tx.execute(sql`insert into offchain_transfers (org_id, entity_id, kind, source, external_id, account, direction, symbol, decimals, amount_base_units, occurred_at, raw, imported_by)
      values (${admin.orgId}, 'ENT-SG-01', 'custodian', 'X', 'x-1', 'A', 'in', 'USDC', 6, 1, now(), '{}'::jsonb, ${admin.userId})`));
    expect(await dbError(direct)).toMatch(/row-level security/);
  });

  it("stay inside an entity scope: the other entity is not found, and the database refuses a write there", async () => {
    expect(await status(importOffchainCsv(scoped, { entityId: "ENT-SG-01", kind: "custodian", source: "X", csv: FILE }, key()))).toBe(404);
    expect(await status(offchainTransfersOf(scoped, "ENT-SG-01"))).toBe(404);
    const direct = withTenant({ userId: scoped.userId, orgId: scoped.orgId }, (tx) => tx.execute(sql`insert into offchain_transfers (org_id, entity_id, kind, source, external_id, account, direction, symbol, decimals, amount_base_units, occurred_at, raw, imported_by)
      values (${scoped.orgId}, 'ENT-SG-01', 'custodian', 'X', 'x-2', 'A', 'in', 'USDC', 6, 1, now(), '{}'::jsonb, ${scoped.userId})`));
    expect(await dbError(direct)).toMatch(/row-level security/);
    const r = await importOffchainCsv(scoped, { entityId: "ENT-SG-02", kind: "exchange", source: "Exchange B (fictional)", csv: FILE }, key());
    expect(r.body.stored).toBe(3);
  });

  it("never change once stored, and never show another organisation", async () => {
    const upd = withTenant({ userId: finance.userId, orgId: finance.orgId }, (tx) => tx.execute(sql`update offchain_transfers set amount_base_units = 2 where org_id = ${finance.orgId}`));
    expect(await dbError(upd)).toMatch(/permission denied/);
    const ae = await resolveTenant({ userId: seed.users["finance@dunehaven-demo.example"], name: "f", email: "finance@dunehaven-demo.example" }, MERCHANT_SEED_ORGS.ae.slug);
    const seen = await withTenant({ userId: ae.userId, orgId: ae.orgId }, (tx) => tx.execute(sql`select count(*)::int as c from offchain_transfers`), { read: true });
    expect((seen.rows[0] as { c: number }).c).toBe(0);
  });

  it("are listed for the Custodian tab across the member's scope only, newest first; an Auditor is not offered them (B240)", async () => {
    const all = await offchainTransfersInScope(finance);
    expect(new Set(all.map((r) => r.entityId))).toEqual(new Set(["ENT-SG-01", "ENT-SG-02"]));
    expect(all.map((r) => r.occurredAt)).toEqual([...all.map((r) => r.occurredAt)].sort().reverse());
    const mine = await offchainTransfersInScope(scoped);
    expect(mine.length).toBe(3);
    expect(mine.every((r) => r.entityId === "ENT-SG-02" && r.source === "Exchange B (fictional)")).toBe(true);
    expect((await offchainTransfersInScope(finance, 2)).length).toBe(2);
    const auditor = { ...finance, role: "auditor" as const };
    expect(await status(offchainTransfersInScope(auditor))).toBe(403);
  });

  it("say what the chain shows: only facts Clearline read, same hash and exact amount, never a provider's claim (B241)", async () => {
    const H = { final: "0x" + "a1".repeat(32), short: "0x" + "b2".repeat(32), claim: "0x" + "c3".repeat(32), unseen: "0x" + "d4".repeat(32) };
    const fact = (hash: string, amount: string, finalised: boolean, source = "recorded_fixture") => sql`insert into chain_transfers
      (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id)
      values (${seed.orgs.sg}, 'ethereum', ${hash}, 0, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222',
      ${amount}, 6, 1, now(), 64, ${finalised}, ${source}, 'ENT-SG-01')`;
    await run(fact(H.final, "250000000", true));
    await run(fact(H.short, "249000000", true));
    const file = ["id,vault,direction,asset,amount,network,tx hash,time",
      `oc-1,Vault 9,in,USDC,250,ethereum,${H.final.toUpperCase().replace("0X", "0x")},2026-11-10T09:00:00Z`,
      `oc-2,Vault 9,in,USDC,250,ethereum,${H.short},2026-11-10T09:01:00Z`,
      `oc-3,Vault 9,in,USDC,250,ethereum,${H.unseen},2026-11-10T09:02:00Z`,
      `oc-4,Vault 9,in,USDC,250,base,${H.final},2026-11-10T09:03:00Z`,
      "oc-5,Vault 9,in,USDC,250,,,2026-11-10T09:04:00Z"].join("\n");
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 9 (fictional)", csv: file }, key());
    const before = await run(sql`select count(*)::int as c from chain_transfers where org_id = ${seed.orgs.sg}`);
    const lines = (await offchainLinesInScope(finance)).filter((l) => l.source === "Custody vault 9 (fictional)");
    expect(Object.fromEntries(lines.map((l) => [l.externalId, l.onChain]))).toEqual({ "oc-1": "final", "oc-2": "amount_differs", "oc-3": "not_seen", "oc-4": "not_seen", "oc-5": "no_hash" });
    // a fact not final yet says so; nothing was matched, written or changed by reading
    await run(sql`update chain_transfers set finalised = false where org_id = ${seed.orgs.sg} and tx_hash = ${H.final}`);
    expect((await offchainLinesInScope(finance)).find((l) => l.externalId === "oc-1")!.onChain).toBe("not_final");
    expect(await run(sql`select count(*)::int as c from chain_transfers where org_id = ${seed.orgs.sg}`)).toEqual(before);
    // a provider file's claim about a transaction is not the chain: the same hash only as provider_export stays "Not seen"
    // (inserted as the test server's superuser with triggers off: a real claim needs a whole provider upload, drizzle/0021)
    const sup = new Pool({ connectionString: process.env.CLEARLINE_TEST_SUPER_URL });
    try {
      const c = await sup.connect();
      try {
        await c.query("begin; set local session_replication_role = replica");
        await c.query(`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id)
          values ($1, 'ethereum', $2, 0, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222', 250000000, 6, 0, now(), 0, false, 'provider_export', 'ENT-SG-01')`, [seed.orgs.sg, H.claim]);
        await c.query("commit");
      } finally { c.release(); }
    } finally { await sup.end(); }
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 9 (fictional)",
      csv: `id,vault,direction,asset,amount,network,tx hash,time\noc-6,Vault 9,in,USDC,250,ethereum,${H.claim},2026-11-10T09:05:00Z` }, key());
    expect((await offchainLinesInScope(finance)).find((l) => l.externalId === "oc-6")!.onChain).toBe("not_seen");
    // another organisation's member sees none of these facts or movements
    const ae = await resolveTenant({ userId: seed.users["finance@dunehaven-demo.example"], name: "f", email: "finance@dunehaven-demo.example" }, MERCHANT_SEED_ORGS.ae.slug);
    expect(await offchainLinesInScope(ae)).toEqual([]);
  });

  it("are in the month-end pack: the entity's local month only, each with what the chain shows; none for an Auditor (B242)", async () => {
    // Asia/Singapore (+08:00): 31 Oct 16:30 UTC is 1 Nov local (in), 30 Nov 16:30 UTC is 1 Dec local (out)
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "exchange", source: "Exchange edge (fictional)",
      csv: "id,vault,direction,asset,amount,time\nedge-in,Desk 1,in,USDC,1,2026-10-31T16:30:00Z\nedge-out,Desk 1,out,USDC,2,2026-11-30T16:30:00Z\nedge-last,Desk 1,out,USDC,3,2026-11-30T15:59:59Z" }, key());
    const pack = (c: TenantContext) => withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => monthEndPackModel(tx, c, "ENT-SG-01", "2026-11"), { read: true });
    const m = await pack(finance);
    const ids = m.custodian!.map((c) => c.externalId);
    expect(ids).toContain("edge-in");
    expect(ids).toContain("edge-last");
    expect(ids).not.toContain("edge-out");
    for (const x of ["cv-1", "cv-2", "cv-3", "oc-1", "oc-6"]) expect(ids, x).toContain(x);
    expect(m.custodian!.every((c, i, a) => i === 0 || a[i - 1].occurredAt <= c.occurredAt)).toBe(true);
    expect(Object.fromEntries(m.custodian!.filter((c) => c.source === "Custody vault 9 (fictional)").map((c) => [c.externalId, c.onChain])))
      .toEqual({ "oc-1": "not_final", "oc-2": "amount_differs", "oc-3": "not_seen", "oc-4": "not_seen", "oc-5": "no_hash", "oc-6": "not_seen" });
    expect(m.custodian!.find((c) => c.externalId === "cv-1")).toMatchObject({ amount: "9007199254.740993", direction: "Received", symbol: "USDC" });
    // the other entity's movements stay in its own pack
    expect(m.custodian!.some((c) => c.source === "Exchange B (fictional)")).toBe(false);
    // an Auditor reads none (drizzle/0147), so the section is left out, not shown as empty
    expect((await pack({ ...finance, role: "auditor" as const })).custodian).toBeUndefined();
    // the CSV: one row each, exact amounts, a movement out is negative; the export is audited with the count
    const csv = new TextDecoder().decode((await monthEndPackFile(finance, "ENT-SG-01", "2026-11", "csv")).body).split("\r\n");
    const rowsOut = csv.filter((l) => l.startsWith("custodian_movement,"));
    expect(rowsOut).toHaveLength(m.custodian!.length);
    expect(rowsOut.find((l) => l.split(",")[1] === "cv-1")!.split(",")[5]).toBe("9007199254.740993");
    expect(rowsOut.find((l) => l.split(",")[1] === "cv-2")!.split(",")[5]).toBe("-12.500000");
    expect(rowsOut.find((l) => l.split(",")[1] === "oc-1")!.split(",")[6]).toBe("not_final");
    const [audit] = await run(sql`select details from audit_events where org_id = ${seed.orgs.sg} and action = 'merchant_month_end_pack_exported' order by at desc limit 1`);
    expect((audit.details as { counts: { custodianMovements: number } }).counts.custodianMovements).toBe(m.custodian!.length);
  });

  it("B245: the Overview's Connectors table has a row per stored kind, with the month's movements; another entity's stay out", async () => {
    const ov = await overviewView(finance, "ENT-SG-01", "2026-11");
    const cust = ov.connectors.find((r) => r.key === "custodian")!;
    const month = (await run(sql`select count(*)::int as n from offchain_transfers where org_id = ${seed.orgs.sg} and entity_id = 'ENT-SG-01' and kind = 'custodian'
      and to_char(occurred_at at time zone 'UTC' + make_interval(mins => (select utc_offset_minutes from merchant_entities where org_id = ${seed.orgs.sg} and id = 'ENT-SG-01')), 'YYYY-MM') = '2026-11'`))[0].n;
    expect(cust).toMatchObject({ source: "Custodian file", events: month, tone: "ok" });
    expect(cust.status).toMatch(/^Newest upload \d{4}-\d{2}-\d{2}$/);
    expect(ov.connectors.map((r) => r.key).slice(-2)).toEqual(["provider", "bank"]);
    // the exchange file was uploaded for ENT-SG-02 only (and the edge file for ENT-SG-01), so each entity counts its own
    const other = await overviewView(scoped, "ENT-SG-02", "2026-11");
    expect(other.connectors.find((r) => r.key === "custodian")).toBeUndefined();
    expect(other.connectors.find((r) => r.key === "exchange")).toMatchObject({ source: "Exchange file" });
  });
});

describe("the Custodian tab past 500 movements (B380)", () => {
  it("the screen reads the newest 500 and one more, the count says how many, and Export CSV has every one", async () => {
    // 520 fictional movements of ENT-SG-01, one minute apart
    const lines = Array.from({ length: 520 }, (_, i) => `b380-${i},Vault 7,in,USDC,1,,,,${new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString()}`);
    await importOffchainCsv(finance, { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 7 (fictional)", csv: ["id,vault,direction,asset,amount,network,tx hash,counterparty,time", ...lines].join("\n") }, key());
    const count = async (entity?: string) => Number((await run(sql`select count(*)::int as n from offchain_transfers where org_id = ${seed.orgs.sg} ${entity ? sql`and entity_id = ${entity}` : sql``}`))[0].n);
    const all = await count();
    expect(all).toBeGreaterThan(520);
    expect(await offchainLinesInScope(finance, 501)).toHaveLength(501);
    expect(await offchainCountInScope(finance)).toBe(all);
    // the file has every movement (it used to stop at the screen's 500), newest first
    const rowsOut = (await offchainListCsv(finance)).body.trimEnd().split("\r\n").slice(1);
    expect(rowsOut).toHaveLength(all);
    expect(rowsOut.filter((l) => l.includes("b380-")).map((l) => l.match(/b380-(\d+)/)![1]).slice(0, 3)).toEqual(["519", "518", "517"]);
    // a member of ENT-SG-02 counts and exports only that entity's movements
    const sg2 = await count("ENT-SG-02");
    expect(await offchainCountInScope(scoped)).toBe(sg2);
    expect((await offchainListCsv(scoped)).body.trimEnd().split("\r\n").slice(1)).toHaveLength(sg2);
    expect(await offchainCountInScope({ ...finance, entityScope: [] })).toBe(0);
    await expect(offchainCountInScope({ ...finance, role: "auditor" as const })).rejects.toMatchObject({ status: 403 });
  });
});
