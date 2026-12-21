/**
 * v4 M5 part 3: GET /v1/matches and /v1/exceptions with an API key, against PostgreSQL 16 and the real route handlers.
 * What the API says must be what the stored decision and the Exceptions screen say. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { exceptionQueue } from "../../src/server/exception-queue";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiException, ApiMatch } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as MATCHES } from "../../src/app/api/control/v1/matches/route";
import { GET as EXCEPTIONS } from "../../src/app/api/control/v1/exceptions/route";
import { GET as TRANSFERS } from "../../src/app/api/control/v1/transfers/route";

const ADMIN = "admin@straits-demo.example", OPS = "ops@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Key ${++n}`, scopes, days: 30 }, `apiv1r-${n}-${Date.now()}`)).body.key!;
type Page<T> = { data: T[]; next_cursor: string | null; error?: { code: string } };
const call = async <T>(get: (r: Request) => Promise<Response>, query = "", k = key) => {
  const r = await get(new Request(`http://127.0.0.1/api/control/v1/x${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as Page<T> };
};
async function all<T>(get: (r: Request) => Promise<Response>, limit: number, query = "") {
  const got: T[] = [];
  let cursor: string | null = null;
  do {
    const r: { status: number; body: Page<T> } = await call<T>(get, `?limit=${limit}${query}${cursor ? `&cursor=${cursor}` : ""}`);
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
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `apiv1r-${e}-${Date.now()}`);
  key = await make(["transfers:read", "matches:read", "exceptions:read"]);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/matches", () => {
  it("returns every stored decision of the key's organisation once, across pages, with exact amounts and a reason", async () => {
    const got = await all<ApiMatch>(MATCHES, 3);
    const stored = await rows(sql`select m.order_id, m.decision, m.ledger->'invoice'->>'amountMinor' as minor, i.entity_id from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id where m.org_id = ${seed.orgs.sg} order by m.order_id collate "C"`);
    expect(stored.length).toBeGreaterThan(3);
    expect(got.map((m) => [m.id, m.status, m.entity_id])).toEqual(stored.map((r) => [r.order_id, r.decision, r.entity_id]));
    for (const [k, m] of got.entries()) {
      expect(m.reason.length).toBeGreaterThan(10);
      expect(m.reason).toContain(m.id);
      expect(m.confidence).toBe(m.status === "matched" ? "high" : m.status === "matched_with_difference" ? "medium" : "low");
      // v4 M2: the same facts as the screens; a payment that is not matched gives none
      if (m.status === "matched" || m.status === "matched_with_difference") expect(["Amount equal", "Amount within your tolerance"]).toContain(m.reason_facts[0]);
      else expect(m.reason_facts).toEqual([]);
      if (m.invoice_amount !== null) expect(BigInt(m.invoice_amount.replace(".", ""))).toBe(BigInt(stored[k].minor as string));
    }
    expect(Object.keys(got[0]).sort()).toEqual([...OPENAPI_V1.components.schemas.Match.required].sort());
    expect(got.some((m) => m.reason_facts.length > 1), "at least one match names more than the amount").toBe(true);
  });

  it("names its transfers by the ids GET /v1/transfers returns", async () => {
    const known = new Set((await all<{ id: string }>(TRANSFERS, 200)).map((t) => t.id));
    const used = (await all<ApiMatch>(MATCHES, 200)).flatMap((m) => m.transfer_ids);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((id) => !known.has(id))).toEqual([]);
  });

  it("never writes an unknown value as zero: an invoice priced in a token with no recorded rate has null amounts", async () => {
    const [{ order_id: id }] = await rows(sql`select order_id from match_records where org_id = ${seed.orgs.sg} and decision = 'exception' order by order_id limit 1`);
    const [{ ledger }] = await rows(sql`select ledger from match_records where org_id = ${seed.orgs.sg} and order_id = ${id}`);
    const unrated = { ...(ledger as object), fiatValue: { status: "needs_rate", pair: "USDT/SGD", reason: "no rate" }, balanceState: "under_credited" };
    await rows(sql`update match_records set ledger = ${JSON.stringify(unrated)}::jsonb where org_id = ${seed.orgs.sg} and order_id = ${id}`);
    try {
      expect((await all<ApiMatch>(MATCHES, 200)).find((m) => m.id === id)).toMatchObject({ invoice_amount: null, credited_amount: null, open_amount: null });
    } finally { await rows(sql`update match_records set ledger = ${JSON.stringify(ledger)}::jsonb where org_id = ${seed.orgs.sg} and order_id = ${id}`); }
  });

  it("filters by status and entity", async () => {
    const every = await all<ApiMatch>(MATCHES, 200);
    expect(await all<ApiMatch>(MATCHES, 2, "&status=exception&entity_id=ENT-SG-01")).toEqual(every.filter((m) => m.status === "exception" && m.entity_id === "ENT-SG-01"));
    expect((await call<ApiMatch>(MATCHES, "?entity_id=ENT-OTHER")).body).toEqual({ data: [], next_cursor: null });
  });
});

describe("GET /v1/exceptions", () => {
  it("returns exactly what the Exceptions screen lists, in its order, across pages", async () => {
    const screen = (await exceptionQueue(admin)).exceptions, got = await all<ApiException>(EXCEPTIONS, 2);
    expect(screen.length).toBeGreaterThan(2);
    expect(got.map((e) => [e.id, e.status, e.type, e.reason])).toEqual(screen.map((e) => [e.id, e.queueStatus, e.type, e.reason]));
    expect(got.find((e) => e.id === "EX-BK-24823")).toMatchObject({ invoice_id: "BK-24823", status: "open", amount: { value: "-324.00", currency: "SGD" }, closed_at: null });
    expect(Object.keys(got[0]).sort()).toEqual([...OPENAPI_V1.components.schemas.Exception.required].sort());
  });

  it("filters by status and type", async () => {
    const every = await all<ApiException>(EXCEPTIONS, 200), type = every[0].type;
    expect(await all<ApiException>(EXCEPTIONS, 1, `&status=open&type=${type}`)).toEqual(every.filter((e) => e.status === "open" && e.type === type));
    expect((await call(EXCEPTIONS, "?status=written_off")).body.data).toEqual([]);
  });
});

it("each endpoint needs its own scope, refuses bad parameters and cursors, and shows no other organisation's rows", async () => {
  const transfersOnly = await make(["transfers:read"]);
  for (const get of [MATCHES, EXCEPTIONS]) {
    expect(await call(get, "", transfersOnly)).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    for (const q of ["?limit=0", "?limit=201", "?status=nope", "?unknown=1", "?cursor=abc", `?cursor=${Buffer.from('["a","b","c"]').toString("base64url")}`]) expect((await call(get, q)).status, q).toBe(400);
  }
  expect((await call(EXCEPTIONS, "?type=nope")).status).toBe(400);
  const foreign = new Set((await rows(sql`select order_id from invoices where org_id <> ${seed.orgs.sg} and order_id not in (select order_id from invoices where org_id = ${seed.orgs.sg})`)).map((r) => r.order_id));
  expect((await all<ApiMatch>(MATCHES, 200)).filter((m) => foreign.has(m.id))).toEqual([]);
});
