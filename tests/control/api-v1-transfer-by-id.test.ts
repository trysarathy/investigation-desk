/**
 * v4 M5 (B184): GET /v1/transfers/{id} with an API key, against PostgreSQL 16 and the real route handler. Each transfer
 * GET /v1/transfers lists, by its id, must read exactly as the list returns it; a transfer also read from the chain is
 * the chain's row, as in the list; the ids a match carries open their transfers; a provider's claim, another
 * organisation's transfer, an unknown or malformed id and a query parameter are refused; the Logs tab keeps the route's
 * pattern, never the id. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiTransfer } from "../../src/lib/clearline/api-v1/transfers";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as MATCHES } from "../../src/app/api/control/v1/matches/route";
import { GET as TRANSFERS } from "../../src/app/api/control/v1/transfers/route";
import { GET as ONE } from "../../src/app/api/control/v1/transfers/[id]/route";

const ADMIN = "admin@straits-demo.example", OPS = "ops@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0;
const listed: ApiTransfer[] = [];
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Transfer key ${++n}`, scopes, days: 30 }, `apiv1t1-${n}-${Date.now()}`)).body.key!;
const one = async (id: string, query = "", k = key) => {
  const r = await ONE(new Request(`http://127.0.0.1/api/control/v1/transfers/${encodeURIComponent(id)}${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as ApiTransfer & { error?: { code: string } } };
};

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  // one recorded transfer is also read from the chain (fictional evidence): the list shows it once, as the chain's row
  await rows(sql`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id, evidence_source, evidence_host, evidence_endpoint, fetched_at)
    select org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations + 5, finalised, 'chain_client', entity_id, 'test', 'rpc.example', 'test', now()
    from chain_transfers where org_id = ${seed.orgs.sg} and source <> 'provider_export' order by tx_hash limit 1`);
  key = await make(["transfers:read"]);
  let cursor: string | null = null;
  do {
    const r = await TRANSFERS(new Request(`http://127.0.0.1/api/control/v1/transfers?limit=200${cursor ? `&cursor=${cursor}` : ""}`, { headers: { authorization: `Bearer ${key}` } }));
    const b = (await r.json()) as { data: ApiTransfer[]; next_cursor: string | null };
    listed.push(...b.data);
    cursor = b.next_cursor;
  } while (cursor && listed.length < 5_000);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/transfers/{id}", () => {
  it("returns each listed transfer exactly as the list returns it, the chain's row where it was read", async () => {
    expect(listed.length).toBeGreaterThan(3);
    expect(listed.filter((x) => x.source === "chain_client")).toHaveLength(1);
    for (const x of listed) {
      const r = await one(x.id);
      expect(r.status, x.id).toBe(200);
      expect(r.body).toEqual(x);
    }
    expect(Object.keys((await one(listed[0].id)).body).sort()).toEqual([...OPENAPI_V1.components.schemas.Transfer.required].sort());
  });

  it("opens the transfers a match names in transfer_ids", async () => {
    const ops = await resolveTenant({ userId: seed.users[OPS], name: OPS, email: OPS }, MERCHANT_SEED_ORGS.sg.slug);
    for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `apiv1transfer-${e}-${Date.now()}`);
    const mk = await make(["matches:read", "transfers:read"]);
    const r = await MATCHES(new Request("http://127.0.0.1/api/control/v1/matches?limit=200", { headers: { authorization: `Bearer ${mk}` } }));
    const ids = ((await r.json()) as { data: { transfer_ids: string[] }[] }).data.flatMap((m) => m.transfer_ids);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids.slice(0, 20)) expect((await one(id, "", mk)).status, id).toBe(200);
  });

  it("a provider's claim, another organisation's transfer, unknown and malformed ids and a query parameter are refused; the scope is required", async () => {
    const [claim] = await rows(sql`select network || ':' || tx_hash || ':' || log_index as id from chain_transfers c where org_id = ${seed.orgs.sg} and source = 'provider_export'
      and not exists (select 1 from chain_transfers d where d.org_id = c.org_id and d.network = c.network and lower(d.tx_hash) = lower(c.tx_hash) and d.log_index = c.log_index and d.source <> 'provider_export') limit 1`);
    if (claim) expect(await one(String(claim.id))).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    const [other] = await rows(sql`select network || ':' || tx_hash || ':' || log_index as id from chain_transfers where org_id = ${seed.orgs.ae} and source <> 'provider_export' limit 1`);
    expect(other).toBeDefined();
    expect(listed.map((x) => x.id)).not.toContain(String(other.id));
    expect(await one(String(other.id))).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    for (const bad of ["base:0xnotthere:0", "not-an-id", "base:0xab", "base:0xab:-1", "Base:0xab:1", ""]) {
      if (bad) expect(await one(bad), bad).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    }
    expect(await one(listed[0].id, "?network=base")).toMatchObject({ status: 400, body: { error: { code: "INVALID_PARAMETER" } } });
    expect(await one(listed[0].id, "", await make(["invoices:read"]))).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    expect((await one(listed[0].id, "", "cl_live_not-a-key")).status).toBe(401);
  });

  it("the Logs tab keeps /v1/transfers/{id}, never the id", async () => {
    const count = async () => Number((await rows(sql`select count(*)::int as n from api_request_log where org_id = ${seed.orgs.sg} and path = '/v1/transfers/{id}'`))[0].n);
    const before = await count();
    await one(listed[0].id);
    expect(await count()).toBe(before + 1);
    expect((await rows(sql`select 1 from api_request_log where path like ${"%" + listed[0].tx_hash + "%"}`)).length).toBe(0);
  });
});
