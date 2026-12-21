/**
 * v4 M5 part 1 (drizzle/0116): API keys against PostgreSQL 16. Shown once and stored as a SHA-256 only; an unscoped Admin
 * only, enforced by the server AND the database; rotation, revocation, expiry, isolation. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey, hashApiKey, listApiKeys, revokeApiKey, rotateApiKey } from "../../src/server/api-keys";
import { API_KEY_RE } from "../../src/lib/clearline/api-keys";
import { RequestRefused } from "../../src/server/errors";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";

const ADMIN = "admin@straits-demo.example", OTHERS = ["finance@straits-demo.example", "approver@straits-demo.example", "ops@straits-demo.example"];
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const users: Record<string, string> = {};
let n = 0;
const key = () => `apikey-test-${++n}-${Date.now()}`;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = async (email: string, q: ReturnType<typeof sql>, org = seed.orgs.sg) => (await withTenant({ userId: users[email], orgId: org }, (tx) => tx.execute(q))).rows as Record<string, unknown>[];
async function refused(p: () => Promise<unknown> | unknown, status: number) {
  try { await p(); } catch (e) { expect((e as AccessDenied | RequestRefused).status).toBe(status); return; }
  throw new Error(`expected ${status}`);
}
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
const input = { name: "Data warehouse sync", scopes: ["transfers:read", "matches:read"], days: "90" };

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const u of MERCHANT_SEED_USERS) users[u.email] = seed.users[u.email];
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("API keys", () => {
  it("the key is shown once: only its hash is stored, and neither a repeat, the audit log nor the saved answer holds it", async () => {
    const admin = await ctx(ADMIN), idem = key();
    const first = await createApiKey(admin, input, idem);
    const secret = first.body.key!;
    expect(first.status).toBe(201);
    expect(secret).toMatch(API_KEY_RE);
    expect(secret.startsWith("cl_test_")).toBe(true); // sample data, so a test key
    const repeat = await createApiKey(admin, input, idem);
    expect(repeat).toMatchObject({ replayed: true, body: { id: first.body.id, key: null } });
    const [stored] = await rows(sql`select key_sha256, row_to_json(k)::text as j from api_keys k where id = ${first.body.id}`);
    expect(stored.key_sha256).toBe(hashApiKey(secret));
    const middle = secret.slice(12, -4);
    for (const q of [sql`select count(*)::int as n from api_keys k where row_to_json(k)::text like ${`%${middle}%`}`,
      sql`select count(*)::int as n from idempotency_records k where row_to_json(k)::text like ${`%${middle}%`}`,
      sql`select count(*)::int as n from audit_events k where row_to_json(k)::text like ${`%${middle}%`}`]) expect((await rows(q))[0].n).toBe(0);
    expect((await rows(sql`select count(*)::int as n from audit_events where action = 'api_key_created' and entity_id = ${first.body.id}`))[0].n).toBe(1);
    const [listed] = await listApiKeys(admin);
    expect(listed).toMatchObject({ name: "Data warehouse sync", status: "active", scopes: input.scopes, lastUsedAt: null });
    expect(Date.parse(listed.expiresAt) - Date.parse(listed.createdAt)).toBe(90 * 86_400_000);
  });

  it("only an unscoped Admin: the server and the database both refuse everyone else", async () => {
    for (const email of OTHERS) {
      const c = await ctx(email);
      await refused(() => listApiKeys(c), 403);
      await refused(() => createApiKey(c, input, key()), 403);
      await dbRefuses(as(email, sql`select app_create_api_key('x', 'cl_test_0000', '0000', ${"a".repeat(64)}, array['transfers:read'], 30)`), /only an Admin/);
      expect(await as(email, sql`select id from api_keys`)).toEqual([]);
    }
    await refused(async () => listApiKeys({ ...(await ctx(ADMIN)), entityScope: ["ENT-SG-01"] }), 403);
    // the app role never reads the hash and never writes the table directly, Admin included
    await dbRefuses(as(ADMIN, sql`select key_sha256 from api_keys`), /permission denied/);
    await dbRefuses(as(ADMIN, sql`update api_keys set expires_at = now()`), /permission denied/);
    await dbRefuses(as(ADMIN, sql`select api_key_admin_org()`), /permission denied/);
    // an Admin of this organisation reads nothing in another one's context
    await dbRefuses(as(ADMIN, sql`select app_revoke_api_key(gen_random_uuid())`, seed.orgs.ae), /only an Admin/);
  });

  it("rotate: a new key with the same scopes, and the old one stops within 24 hours; it is rotated once", async () => {
    const admin = await ctx(ADMIN);
    const old = (await createApiKey(admin, { ...input, name: "Ops dashboard" }, key())).body;
    const next = (await rotateApiKey(admin, { keyId: old.id }, key())).body;
    expect(next.key).toMatch(API_KEY_RE);
    expect(next.key).not.toBe(old.key);
    const list = await listApiKeys(admin), before = list.find((k) => k.id === old.id)!, after = list.find((k) => k.id === next.id)!;
    expect(before.status).toBe("stopping");
    expect(Date.parse(before.expiresAt) - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
    expect(after).toMatchObject({ name: "Ops dashboard", scopes: before.scopes, status: "active" });
    await refused(() => rotateApiKey(admin, { keyId: old.id }, key()), 404);
  });

  it("revoke: at once, once, and never restored or extended", async () => {
    const admin = await ctx(ADMIN);
    const k = (await createApiKey(admin, { ...input, name: "Sandbox" }, key())).body;
    expect((await revokeApiKey(admin, { keyId: k.id }, key())).status).toBe(200);
    expect((await listApiKeys(admin)).find((x) => x.id === k.id)!.status).toBe("revoked");
    await refused(() => revokeApiKey(admin, { keyId: k.id }, key()), 404);
    await refused(() => rotateApiKey(admin, { keyId: k.id }, key()), 404);
    await dbRefuses(ownerDb().execute(sql`update api_keys set revoked_at = null where id = ${k.id}`), /never restored/);
    await dbRefuses(ownerDb().execute(sql`update api_keys set expires_at = expires_at + interval '1 day' where id = ${k.id}`), /never extended/);
    await dbRefuses(ownerDb().execute(sql`update api_keys set scopes = array['exceptions:read'] where id = ${k.id}`), /never change/);
    await dbRefuses(ownerDb().execute(sql`delete from api_keys where id = ${k.id}`), /./);
  });

  it("refuses an unknown or writing scope, no scope, an open-ended key, and a 21st working key", async () => {
    const admin = await ctx(ADMIN);
    for (const bad of [{ scopes: ["exceptions:write"] }, { scopes: [] }, { scopes: ["matches:read", "matches:read"] }, { days: "0" }, { days: "9999" }, { name: "  " }]) {
      await expect((async () => createApiKey(admin, { ...input, ...bad }, key()))()).rejects.toThrow();
    }
    await dbRefuses(as(ADMIN, sql`select app_create_api_key('x', 'cl_test_0000', '0000', ${"b".repeat(64)}, array['exceptions:write'], 30)`), /api_keys_scopes_chk/);
    const have = (await listApiKeys(admin)).filter((k) => k.status === "active" || k.status === "stopping").length;
    for (let i = have; i < 20; i++) await createApiKey(admin, { ...input, name: `Key ${i}` }, key());
    await refused(() => createApiKey(admin, input, key()), 409);
  });
});
