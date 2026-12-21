/**
 * v4 M5 part 2 (drizzle/0117): GET /v1/transfers with an API key, against PostgreSQL 16 and the real route handler.
 * Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey, hashApiKey, listApiKeys, revokeApiKey, rotateApiKey } from "../../src/server/api-keys";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { LIMITS, keyHash } from "../../src/server/rate-limit";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { decodeCursor, type ApiTransfer } from "../../src/lib/clearline/api-v1/transfers";
import { GET } from "../../src/app/api/control/v1/transfers/route";

const ADMIN = "admin@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, good: { id: string; key: string };
let n = 0;
const idem = () => `apiv1-test-${++n}-${Date.now()}`;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes = ["transfers:read"]) => { const b = (await createApiKey(admin, { name: `Key ${++n}`, scopes, days: 30 }, idem())).body; return { id: b.id, key: b.key! }; };
const call = async (key: string | null, query = "", headers: Record<string, string> = {}) => {
  const r = await GET(new Request(`http://127.0.0.1/api/control/v1/transfers${query}`, { headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } }));
  return { status: r.status, headers: r.headers, body: (await r.json()) as { data: ApiTransfer[]; next_cursor: string | null; error?: { code: string } } };
};

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  expect(MERCHANT_SEED_USERS.some((u) => u.email === ADMIN)).toBe(true);
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  good = await make();
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/transfers", () => {
  it("returns every on-chain transfer of the key's organisation once, across pages, newest first, and nothing else", async () => {
    // one transfer both recorded and read from the chain is one transfer
    await rows(sql`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id, evidence_source, evidence_host, evidence_endpoint, fetched_at)
      select org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, 'chain_client', entity_id, 'test', 'rpc.example', 'test', now()
      from chain_transfers where org_id = ${seed.orgs.sg} and source <> 'provider_export' order by tx_hash limit 1`);
    const expected = await rows(sql`select distinct network || ':' || lower(tx_hash) || ':' || log_index as id from chain_transfers where org_id = ${seed.orgs.sg} and source <> 'provider_export'`);
    const got: ApiTransfer[] = [];
    let cursor: string | null = null;
    do {
      const r = await call(good.key, `?limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      expect(r.status).toBe(200);
      got.push(...r.body.data);
      cursor = r.body.next_cursor;
    } while (cursor && got.length < 5_000);
    expect(expected.length).toBeGreaterThan(7);
    expect(got.map((x) => x.id.toLowerCase()).sort()).toEqual(expected.map((x) => String(x.id)).sort());
    expect(got.map((x) => x.block_time)).toEqual([...got.map((x) => x.block_time)].sort().reverse());
    expect(got.filter((x) => x.source === "chain_client").length).toBe(1);
    // the published description lists exactly the fields that are returned
    expect(Object.keys(got[0]).sort()).toEqual([...OPENAPI_V1.components.schemas.Transfer.required].sort());
  });

  it("amounts are exact strings, beyond what a float holds, and addresses are readable", async () => {
    // a new transfer, one base unit away from what a float could hold
    await rows(sql`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id)
      select org_id, network, tx_hash || '_big', log_index, token_contract, from_address, to_address, 9007199254740993000001, 6, block, now(), confirmations, finalised, source, entity_id
      from chain_transfers where org_id = ${seed.orgs.sg} and source not in ('provider_export', 'chain_client') limit 1`);
    const { body } = await call(good.key, "?limit=200");
    expect(body.data[0]).toMatchObject({ amount: "9007199254740993.000001", amount_base_units: "9007199254740993000001" });
    for (const x of body.data) {
      const [{ a, f, t }] = await rows(sql`select amount_base_units::text as a, from_address as f, to_address as t from chain_transfers where org_id = ${seed.orgs.sg} and network = ${x.network} and tx_hash = ${x.tx_hash} and log_index = ${x.log_index} and source = ${x.source}`);
      expect(x.amount_base_units).toBe(a);
      expect(BigInt(x.amount.replace(".", "")) * 10n ** BigInt(x.token.decimals - x.amount.split(".")[1].length)).toBe(BigInt(a as string));
      expect([x.from, x.to]).toEqual([f, t]);
    }
  });

  it("no key, a made-up key, a signed-in cookie alone and a key in the address all get the same 401", async () => {
    const answers = [await call(null), await call(`cl_test_${"0".repeat(48)}`), await call("nonsense"), await call(null, "", { cookie: "clearline.session_token=x" }), await call(null, `?key=${good.key}`)];
    for (const a of answers) { expect(a.status).toBe(401); expect(a.body).toEqual(answers[0].body); }
  });

  it("scope, revocation, rotation, expiry and the creator's role are checked on every request", async () => {
    const other = await make(["matches:read"]);
    expect(await call(other.key)).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    const rotated = await make(), next = (await rotateApiKey(admin, { keyId: rotated.id }, idem())).body.key!;
    expect((await call(rotated.key)).status).toBe(200); // still works for up to 24 hours
    expect((await call(next)).status).toBe(200);
    await rows(sql`update api_keys set expires_at = now() where key_sha256 = ${hashApiKey(rotated.key)}`);
    expect((await call(rotated.key)).status).toBe(401);
    const gone = await make();
    await revokeApiKey(admin, { keyId: gone.id }, idem());
    expect((await call(gone.key)).status).toBe(401);
    await rows(sql`update organization_memberships set role = 'viewer' where org_id = ${seed.orgs.sg} and user_id = ${admin.userId}`);
    try { expect((await call(good.key)).status).toBe(401); } finally { await rows(sql`update organization_memberships set role = 'admin' where org_id = ${seed.orgs.sg} and user_id = ${admin.userId}`); }
    expect((await call(good.key)).status).toBe(200);
    expect((await listApiKeys(admin)).find((k) => k.id === good.id)!.lastUsedAt).not.toBeNull();
  });

  it("refuses a bad parameter or cursor with 400, and too many requests with 429", async () => {
    for (const q of ["?limit=0", "?limit=201", "?limit=x", "?network=../x", "?unknown=1", "?cursor=abc"]) expect((await call(good.key, q)).status).toBe(400);
    expect(decodeCursor(Buffer.from('["2026-01-01","a","b",1]').toString("base64url"))).toBeNull();
    expect((await call(good.key, "?network=solana")).body).toEqual({ data: [], next_cursor: null });
    await rows(sql`insert into auth_rate_events (scope, key_hash) select 'api_key_use', ${keyHash("api_key_use", good.id)} from generate_series(1, ${LIMITS.api_key_use.max}::int)`);
    const limited = await call(good.key);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("600");
  });
});
