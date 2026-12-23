/**
 * v4 M5 (B139): GET /v1/wallets with an API key, against PostgreSQL 16 and the real route handler. The API must list
 * exactly the wallets the Wallets screen lists on its Listed and Removed tabs (walletsView), by id, and nothing an
 * organisation did not list. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { walletsView } from "../../src/server/wallets";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiWallet } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as WALLETS } from "../../src/app/api/control/v1/wallets/route";
import { GET as INVOICES } from "../../src/app/api/control/v1/invoices/route";

const ADMIN = "admin@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0;
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Wal key ${++n}`, scopes, days: 30 }, `apiv1w-${n}-${Date.now()}`)).body.key!;
type Page<T> = { data: T[]; next_cursor: string | null; error?: { code: string } };
const call = async <T>(get: (r: Request) => Promise<Response>, query = "", k = key) => {
  const r = await get(new Request(`http://127.0.0.1/api/control/v1/wallets${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as Page<T> };
};
async function all(limit: number, query = "") {
  const got: ApiWallet[] = [];
  let cursor: string | null = null;
  do {
    const r: { status: number; body: Page<ApiWallet> } = await call<ApiWallet>(WALLETS, `?limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`);
    expect(r.status).toBe(200);
    got.push(...r.body.data);
    cursor = r.body.next_cursor;
  } while (cursor && got.length < 5_000);
  return got;
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  // fictional listed wallets: two entities, two networks, one taken off the list, and one in another organisation
  const add = (org: string, entity: string, network: string, address: string, label: string, status = "active") => ownerDb().execute(sql`insert into entity_wallets
    (org_id, entity_id, network, address, label, status, removed_at) values (${org}, ${entity}, ${network}, ${address}, ${label}, ${status}, ${status === "removed" ? new Date() : null})`);
  await add(seed.orgs.sg, "ENT-SG-01", "base", "0x00000000000000000000000000000000000b0a51", "Treasury – Base (fictional)");
  await add(seed.orgs.sg, "ENT-SG-01", "ethereum", "0x00000000000000000000000000000000000e7401", "Receipts – Ethereum (fictional)");
  await add(seed.orgs.sg, "ENT-SG-02", "base", "0x00000000000000000000000000000000000b0a52", "Old receipts (fictional)", "removed");
  await add(seed.orgs.sg, "ENT-SG-02", "tron", "TXk8rQSAvPvBBNtqSoY6nCfsXWCSSpTVQF", "Receipts – Tron (fictional)");
  const [ae] = await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.ae} order by id limit 1`);
  await add(seed.orgs.ae, String(ae.id), "base", "0x00000000000000000000000000000000000b0a53", "Another organisation (fictional)");
  key = await make(["wallets:read"]);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/wallets", () => {
  it("lists exactly the screen's listed and removed wallets once, by id, across pages", async () => {
    const got = await all(2);
    const view = (await walletsView(admin, Date.now())).rows;
    const screen = [...view.listed.map((w) => [w.id, "active"]), ...view.removed.map((w) => [w.id, "removed"])].sort(([a], [b]) => (a! < b! ? -1 : 1));
    expect(screen.length).toBeGreaterThan(2);
    expect(got.map((w) => [w.id, w.status])).toEqual(screen);
    expect(got.some((w) => w.status === "removed") && got.some((w) => w.status === "active")).toBe(true);
    const stored = new Map((await rows(sql`select id, network, address, label, entity_id from entity_wallets where org_id = ${seed.orgs.sg}`)).map((r) => [r.id as string, r]));
    for (const w of got) {
      const s = stored.get(w.id)!;
      expect([w.network, w.address, w.label, w.entity_id]).toEqual([s.network, s.address, s.label, s.entity_id]);
      expect(Number.isInteger(w.transfers)).toBe(true);
    }
    expect(Object.keys(got[0]).sort()).toEqual([...OPENAPI_V1.components.schemas.Wallet.required].sort());
  });

  it("filters by status, network and entity, and pages filtered lists the same way", async () => {
    const every = await all(200);
    expect(await all(1, "&status=removed")).toEqual(every.filter((w) => w.status === "removed"));
    const net = every[0].network;
    expect(await all(1, `&network=${net}`)).toEqual(every.filter((w) => w.network === net));
    const ent = every[0].entity_id;
    expect(await all(1, `&entity_id=${ent}`)).toEqual(every.filter((w) => w.entity_id === ent));
    expect((await call(WALLETS, "?entity_id=ENT-OTHER")).body).toEqual({ data: [], next_cursor: null });
  });

  it("refuses bad parameters and cursors, needs its own scope, and shows no other organisation's wallets", async () => {
    for (const q of ["?status=nope", "?limit=0", "?limit=201", "?other=1"]) expect((await call(WALLETS, q)).body.error?.code).toBe("INVALID_PARAMETER");
    expect((await call(WALLETS, "?cursor=abc")).body.error?.code).toBe("INVALID_CURSOR");
    const invoicesOnly = await make(["invoices:read"]);
    expect((await call(WALLETS, "", invoicesOnly)).status).toBe(403);
    expect((await call(INVOICES, "", key)).status).toBe(403); // wallets:read opens nothing else
    const foreign = new Set((await rows(sql`select id from entity_wallets where org_id <> ${seed.orgs.sg}`)).map((r) => r.id));
    expect(foreign.size).toBeGreaterThan(0);
    expect((await all(200)).filter((w) => foreign.has(w.id))).toEqual([]);
  });

  it("the database accepts the new scope and still refuses any other, and a key's scopes still never change", async () => {
    const [{ id }] = await rows(sql`select id from api_keys where org_id = ${seed.orgs.sg} and scopes = array['wallets:read'] limit 1`);
    expect(id).toBeTruthy();
    await dbRefuses(ownerDb().execute(sql`update api_keys set scopes = array['wallets:read','matches:read'] where id = ${id}`), /never change/);
    await dbRefuses(ownerDb().execute(sql`insert into api_keys (org_id, name, prefix, last4, key_sha256, scopes, valid_days, created_by, expires_at)
      select org_id, 'x', prefix, last4, repeat('a', 64), array['wallets:write'], valid_days, created_by, expires_at from api_keys where id = ${id}`), /api_keys_scopes_chk/);
  });
});
