/**
 * v4 M5 (B133): GET /v1/invoices with an API key, against PostgreSQL 16 and the real route handler. The API must list
 * exactly what the Invoices screen lists (invoicesList), newest first, with exact amounts. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { invoicesList } from "../../src/server/invoices";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiInvoice } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as INVOICES } from "../../src/app/api/control/v1/invoices/route";
import { GET as MATCHES } from "../../src/app/api/control/v1/matches/route";

const ADMIN = "admin@straits-demo.example", OPS = "ops@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0;
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Inv key ${++n}`, scopes, days: 30 }, `apiv1i-${n}-${Date.now()}`)).body.key!;
type Page<T> = { data: T[]; next_cursor: string | null; error?: { code: string } };
const call = async <T>(get: (r: Request) => Promise<Response>, query = "", k = key) => {
  const r = await get(new Request(`http://127.0.0.1/api/control/v1/invoices${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as Page<T> };
};
async function all(limit: number, query = "") {
  const got: ApiInvoice[] = [];
  let cursor: string | null = null;
  do {
    const r: { status: number; body: Page<ApiInvoice> } = await call<ApiInvoice>(INVOICES, `?limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`);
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
  const ops = await resolveTenant({ userId: seed.users[OPS], name: OPS, email: OPS }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `apiv1i-${e}-${Date.now()}`);
  key = await make(["invoices:read"]);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/invoices", () => {
  it("lists exactly the Invoices screen's rows once, newest first, across pages, with exact amounts", async () => {
    const got = await all(3);
    const screen = await invoicesList(admin);
    expect(screen.length).toBeGreaterThan(3);
    expect(got.map((i) => [i.id, i.status, i.entity_id, i.exception_id])).toEqual(screen.map((i) => [i.orderId, i.state, i.entityId, i.exceptionId]));
    for (let k = 1; k < got.length; k++) expect(got[k - 1].issued_at >= got[k].issued_at).toBe(true);
    expect(new Set(got.map((i) => i.id)).size).toBe(got.length);
    const stored = new Map((await rows(sql`select order_id, amount_minor::text as minor from invoices where org_id = ${seed.orgs.sg}`)).map((r) => [r.order_id as string, r.minor as string | null]));
    for (const i of got) {
      const minor = stored.get(i.id);
      if (minor === null || minor === undefined) expect(i.amount).toBeNull();
      else expect(BigInt(i.amount!.replace(/^-/, "").replace(".", "")) * (i.amount!.startsWith("-") ? -1n : 1n)).toBe(BigInt(minor));
    }
    expect(Object.keys(got[0]).sort()).toEqual([...OPENAPI_V1.components.schemas.Invoice.required].sort());
    expect(got.some((i) => i.status === "paid") && got.some((i) => i.status !== "paid"), "the seed has paid and unpaid invoices").toBe(true);
  });

  it("filters by status and entity, and pages filtered lists the same way", async () => {
    const every = await all(200);
    const status = every.find((i) => i.status !== every[0].status)!.status;
    expect(await all(2, `&status=${status}`)).toEqual(every.filter((i) => i.status === status));
    expect(await all(2, "&entity_id=ENT-SG-02")).toEqual(every.filter((i) => i.entity_id === "ENT-SG-02"));
    expect((await call(INVOICES, "?entity_id=ENT-OTHER")).body).toEqual({ data: [], next_cursor: null });
  });

  it("refuses bad parameters and cursors, needs its own scope, and shows no other organisation's invoices", async () => {
    for (const q of ["?status=nope", "?limit=0", "?limit=201", "?other=1"]) expect((await call(INVOICES, q)).body.error?.code).toBe("INVALID_PARAMETER");
    expect((await call(INVOICES, "?cursor=abc")).body.error?.code).toBe("INVALID_CURSOR");
    const matchesOnly = await make(["matches:read"]);
    expect((await call(INVOICES, "", matchesOnly)).status).toBe(403);
    expect((await call(MATCHES, "", key)).status).toBe(403); // invoices:read opens nothing else
    const foreign = new Set((await rows(sql`select order_id from invoices where org_id <> ${seed.orgs.sg} and order_id not in (select order_id from invoices where org_id = ${seed.orgs.sg})`)).map((r) => r.order_id));
    expect(foreign.size).toBeGreaterThan(0);
    expect((await all(200)).filter((i) => foreign.has(i.id))).toEqual([]);
  });

  it("the database accepts the new scope and still refuses any other, and a key's scopes still never change", async () => {
    const [{ id }] = await rows(sql`select id from api_keys where org_id = ${seed.orgs.sg} and scopes = array['invoices:read'] limit 1`);
    expect(id).toBeTruthy();
    await dbRefuses(ownerDb().execute(sql`update api_keys set scopes = array['invoices:read','matches:read'] where id = ${id}`), /never change/);
    await dbRefuses(ownerDb().execute(sql`insert into api_keys (org_id, name, prefix, last4, key_sha256, scopes, valid_days, created_by, expires_at)
      select org_id, 'x', prefix, last4, repeat('a', 64), array['invoices:write'], valid_days, created_by, expires_at from api_keys where id = ${id}`), /api_keys_scopes_chk/);
  });
});
