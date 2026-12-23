/**
 * v1 design-fluid against PostgreSQL 16: the command palette's server search (src/server/palette-search.ts) goes through
 * the tenant RLS read path. A member of org B never sees org A's payment references, exception ids or batch ids, even
 * searching for them by exact id. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { paletteSearch } from "../../src/server/palette-search";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `ps-key-${++n}-${Date.now()}`;
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const ids = async (table: string, col: string, slug: string) =>
  ((await ownerDb().execute(sql.raw(`select ${col} as id from ${table} where org_id = (select id from organizations where slug = '${slug}') order by 1`))).rows as { id: string }[]).map((r) => r.id);

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", "sg");
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, key());
  await runReconciliation(await ctx("ops@dunehaven-demo.example", "ae"), "ENT-AE-03", key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("command palette search", () => {
  it("finds the member's own payment references, exception ids and batch ids", async () => {
    const r = await paletteSearch(await ctx("finance@straits-demo.example", "sg"), "BK-248");
    expect(r.payments.length).toBeGreaterThan(0);
    expect(r.payments.every((id) => id.includes("BK-248"))).toBe(true);
    expect((await paletteSearch(await ctx("finance@straits-demo.example", "sg"), "EX-BK-24823")).exceptions).toEqual(["EX-BK-24823"]);
    const batches = await ids("settlement_batches", "batch_id", SLUG.sg);
    expect(batches.length).toBeGreaterThan(0);
    expect((await paletteSearch(await ctx("ops@straits-demo.example", "sg"), batches[0])).batches).toContain(batches[0]);
  });

  it("org B's search never returns org A's ids, even searched for exactly", async () => {
    const a = { payments: await ids("invoices", "order_id", SLUG.sg), exceptions: await ids("recon_exceptions", "id", SLUG.sg), batches: await ids("settlement_batches", "batch_id", SLUG.sg) };
    const bOwn = { payments: await ids("invoices", "order_id", SLUG.ae), exceptions: await ids("recon_exceptions", "id", SLUG.ae), batches: await ids("settlement_batches", "batch_id", SLUG.ae) };
    expect(a.payments.length + a.exceptions.length + a.batches.length).toBeGreaterThan(3);
    const onlyA = (k: keyof typeof a) => a[k].filter((x) => !bOwn[k].includes(x));
    for (const email of ["finance@dunehaven-demo.example", "ops@dunehaven-demo.example", "approver@dunehaven-demo.example"]) {
      const b = await ctx(email, "ae");
      for (const k of ["payments", "exceptions", "batches"] as const) {
        for (const id of onlyA(k).slice(0, 6)) {
          const r = await paletteSearch(b, id);
          expect(r[k], `${email} searching ${id}`).not.toContain(id);
          for (const kk of ["payments", "exceptions", "batches"] as const) for (const got of r[kk]) expect(bOwn[kk]).toContain(got);
        }
      }
      for (const q of ["BK", "EX", "B-", "%", "__"]) {
        const r = await paletteSearch(b, q);
        for (const kk of ["payments", "exceptions", "batches"] as const) for (const got of r[kk]) expect(bOwn[kk], `${email} ${q}`).toContain(got);
      }
    }
  });

  it("a short query returns nothing, and LIKE wildcards are literal", async () => {
    const f = await ctx("finance@straits-demo.example", "sg");
    const none = { payments: [], exceptions: [], batches: [], transactions: [], wallets: [], customers: [] };
    expect(await paletteSearch(f, "B")).toEqual(none);
    expect(await paletteSearch(f, "%%")).toEqual(none);
    expect(await paletteSearch(f, "__")).toEqual(none);
    expect(await paletteSearch(f, "%%%%%%%%")).toEqual(none);
  });

  // v4 M3a (B150): the mockup's "Search tx hash, address, invoice, counterparty"
  it("a transaction hash finds the payment its match names, never across organisations", async () => {
    const hashOf = async (slug: string) => ((await ownerDb().execute(sql`select x->>'txHash' as h, m.order_id as o from match_records m
      cross join lateral jsonb_array_elements(coalesce(m.chain->'transfers', '[]'::jsonb)) x where m.org_id = (select id from organizations where slug = ${slug})
      and x->>'txHash' is not null order by 1 limit 20`)).rows as { h: string; o: string }[]);
    const a = await hashOf(SLUG.sg), b = await hashOf(SLUG.ae);
    expect(a.length).toBeGreaterThan(0);
    const f = await ctx("finance@straits-demo.example", "sg");
    const r = await paletteSearch(f, a[0].h);
    expect(r.transactions).toContainEqual({ id: a[0].o, label: a[0].h });
    expect((await paletteSearch(f, a[0].h.slice(0, 5))).transactions).toEqual([]); // under PALETTE_HEX_MIN: no hash search
    expect((await paletteSearch(f, a[0].h.slice(2, 12).toUpperCase())).transactions.map((x) => x.id)).toContain(a[0].o); // case does not matter
    const other = await ctx("finance@dunehaven-demo.example", "ae");
    for (const { h, o } of a.filter((x) => !b.some((y) => y.h === x.h)).slice(0, 5)) {
      const got = await paletteSearch(other, h);
      expect(got.transactions.map((x) => x.id), h).not.toContain(o);
      expect(got.transactions.every((x) => b.some((y) => y.o === x.id))).toBe(true);
    }
  });

  it("a watched wallet's address or label finds it; removed wallets, other organisations and other entities do not", async () => {
    const [sg] = (await ownerDb().execute(sql`select id from organizations where slug = ${SLUG.sg}`)).rows as { id: string }[];
    const [ae] = (await ownerDb().execute(sql`select id from organizations where slug = ${SLUG.ae}`)).rows as { id: string }[];
    const [aeEnt] = (await ownerDb().execute(sql`select id from merchant_entities where org_id = ${ae.id} order by id limit 1`)).rows as { id: string }[];
    const add = (org: string, entity: string, address: string, label: string, removed = false) => ownerDb().execute(sql`insert into entity_wallets
      (org_id, entity_id, network, address, label, status, removed_at) values (${org}, ${entity}, 'base', ${address}, ${label}, ${removed ? "removed" : "active"}, ${removed ? new Date() : null})`);
    await add(sg.id, "ENT-SG-01", "0x00000000000000000000000000000000005ea4c1", "Palette receipts (fictional)");
    await add(sg.id, "ENT-SG-02", "0x00000000000000000000000000000000005ea4c2", "Palette old (fictional)", true);
    await add(sg.id, "ENT-US-02", "0x00000000000000000000000000000000005ea4c3", "Palette US (fictional)");
    await add(ae.id, aeEnt.id, "0x00000000000000000000000000000000005ea4c4", "Palette other org (fictional)");
    const f = await ctx("finance@straits-demo.example", "sg");
    const r = await paletteSearch(f, "005ea4c");
    expect(r.wallets.map((w) => w.id).sort()).toEqual(["0x00000000000000000000000000000000005ea4c1", "0x00000000000000000000000000000000005ea4c3"]);
    expect(r.wallets[0].label).toMatch(/^Palette .* · 0x0+5ea4c/);
    expect((await paletteSearch(f, "Palette rec")).wallets.map((w) => w.id)).toEqual(["0x00000000000000000000000000000000005ea4c1"]);
    expect((await paletteSearch(await ctx("finance@dunehaven-demo.example", "ae"), "005ea4c")).wallets.map((w) => w.id)).toEqual(["0x00000000000000000000000000000000005ea4c4"]);
    // an entity-scoped member (scope applied in the app after RLS, as for every other kind) sees only its entities' wallets
    expect((await paletteSearch({ ...f, entityScope: ["ENT-US-02"] }, "005ea4c")).wallets.map((w) => w.id)).toEqual(["0x00000000000000000000000000000000005ea4c3"]);
  });

  it("a customer name from the orders file finds its payments, never across organisations", async () => {
    const [sg] = (await ownerDb().execute(sql`select id from organizations where slug = ${SLUG.sg}`)).rows as { id: string }[];
    await ownerDb().execute(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at, customer)
      values (${sg.id}, 'PAL-CUST-1', 'ENT-SG-01', 12345, 'SGD', 'open', now(), 'Harbourlight Ceramics (fictional)')`);
    const r = await paletteSearch(await ctx("finance@straits-demo.example", "sg"), "harbourlight");
    expect(r.customers).toEqual([{ id: "PAL-CUST-1", label: "Harbourlight Ceramics (fictional) · PAL-CUST-1" }]);
    expect((await paletteSearch(await ctx("finance@dunehaven-demo.example", "ae"), "Harbourlight")).customers).toEqual([]);
  });
});
