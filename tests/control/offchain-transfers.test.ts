/**
 * v4 M1 (B239, drizzle/0147): a custodian's or exchange's transaction-history CSV is stored exactly, once, by the people
 * who upload files, inside their entity scope. Against PostgreSQL 16: the database itself refuses an Admin, a write
 * outside the scope, a change to a stored row and a read from another organisation. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { createUser, grantMembership } from "../../src/server/admin";
import { importOffchainCsv, offchainTransfersInScope, offchainTransfersOf } from "../../src/server/offchain-transfers";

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
});
