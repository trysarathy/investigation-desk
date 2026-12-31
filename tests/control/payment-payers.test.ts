/**
 * B224 against PostgreSQL 16 (mockup 02-transactions "From: Lumen Retail"): the invoice customers the Transactions
 * list may name, read as the Invoices screen reads them (B127 the accounting system's contact, B131 the orders file's
 * customer), same organisation and entity scope only, never guessed. Fictional data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { listMerchantPayments, merchantPaymentsPage, runReconciliation } from "../../src/server/merchant";
import { createUser, grantMembership } from "../../src/server/admin";
import { invoiceCustomers } from "../../src/server/payment-payers";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const SG = MERCHANT_SEED_ORGS.sg.slug, AE = MERCHANT_SEED_ORGS.ae.slug;
const ctx = (email: string, slug: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const UP = "00000000-0000-4000-8000-00000000b224";
let a: { orderId: string; entityId: string }, b: { orderId: string; entityId: string };

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const ops = await ctx("ops@straits-demo.example", SG);
  const ents = (await rows(sql`select distinct entity_id from invoices where org_id = ${seed.orgs.sg} order by entity_id`)).map((r) => String(r.entity_id));
  for (const e of ents) await runReconciliation(ops, e, `pp-${e}-${Date.now()}`);
  // one invoice in each of two entities, each given an accounting-system contact
  const inv = await rows(sql`select distinct on (entity_id) order_id, entity_id from invoices where org_id = ${seed.orgs.sg} order by entity_id, order_id`);
  a = { orderId: String(inv[0].order_id), entityId: String(inv[0].entity_id) };
  b = { orderId: String(inv[1].order_id), entityId: String(inv[1].entity_id) };
  await ownerDb().execute(sql`alter table ledger_invoices disable trigger user`);
  try {
    for (const [x, name] of [[a, "  Lumen Retail (fictional) "], [b, "Kite Studio (fictional)"]] as const)
      await ownerDb().execute(sql`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
        values (${seed.orgs.sg}, ${x.entityId}, ${x.orderId}, null, ${name}, 'SGD', 100, 'open', '2026-11-01', '2026-11-30', ${UP}, 1, ${seed.users["finance@straits-demo.example"]})`);
  } finally { await ownerDb().execute(sql`alter table ledger_invoices enable trigger user`); }
  const id = await createUser(ownerDb(), { email: "finance-scoped@straits-demo.example", name: "finance-scoped (fictional)", password: PASSWORD });
  seed.users["finance-scoped@straits-demo.example"] = id;
  await grantMembership(ownerDb(), { orgSlug: SG, email: "finance-scoped@straits-demo.example", role: "finance", entities: [a.entityId] });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("B224 invoiceCustomers", () => {
  it("gives the accounting system's contact, trimmed, and leaves out orders with no customer on file", async () => {
    const fin = await ctx("finance@straits-demo.example", SG);
    const none = String((await rows(sql`select order_id from invoices where org_id = ${seed.orgs.sg} and order_id not in (${a.orderId}, ${b.orderId}) and coalesce(customer, '') = '' limit 1`))[0].order_id);
    const m = await invoiceCustomers(fin, [a.orderId, b.orderId, none, a.orderId]);
    expect(m.get(a.orderId)).toBe("Lumen Retail (fictional)");
    expect(m.get(b.orderId)).toBe("Kite Studio (fictional)");
    expect(m.has(none)).toBe(false);
    expect((await invoiceCustomers(fin, [])).size).toBe(0);
  });
  it("keeps entity scope: a member scoped to one entity never reads the other entity's customer", async () => {
    const m = await invoiceCustomers(await ctx("finance-scoped@straits-demo.example", SG), [a.orderId, b.orderId]);
    expect(m.get(a.orderId)).toBe("Lumen Retail (fictional)");
    expect(m.has(b.orderId)).toBe(false);
  });
  it("another organisation reads nothing of these invoices", async () => {
    const m = await invoiceCustomers(await ctx("finance@dunehaven-demo.example", AE), [a.orderId, b.orderId]);
    expect([...m.values()]).not.toContain("Lumen Retail (fictional)");
    expect([...m.values()]).not.toContain("Kite Studio (fictional)");
  });
});

describe("B350 the Transactions search finds a payment by the customer its From column names", () => {
  // one engine-matched payment and one exception, both given a customer sharing the word "Quillmere"
  let hit: { orderId: string; entityId: string }, miss: { orderId: string; entityId: string };
  beforeAll(async () => {
    const pick = async (decisions: string[]) => {
      const r = (await rows(sql`select m.order_id, i.entity_id from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
        where m.org_id = ${seed.orgs.sg} and m.decision in (${sql.join(decisions.map((d) => sql`${d}`), sql`, `)}) and m.order_id not in (${a.orderId}, ${b.orderId}) order by m.order_id limit 1`))[0];
      return { orderId: String(r.order_id), entityId: String(r.entity_id) };
    };
    hit = await pick(["matched", "matched_with_difference"]);
    miss = await pick(["exception"]);
    await ownerDb().execute(sql`alter table ledger_invoices disable trigger user`);
    try {
      for (const [x, name, row] of [[hit, "Quillmere Trading (fictional)", 2], [miss, "Quillmere Holdings (fictional)", 3]] as const)
        await ownerDb().execute(sql`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
          values (${seed.orgs.sg}, ${x.entityId}, ${x.orderId}, null, ${name}, 'SGD', 100, 'open', '2026-11-01', '2026-11-30', ${UP}, ${row}, ${seed.users["finance@straits-demo.example"]})`);
    } finally { await ownerDb().execute(sql`alter table ledger_invoices enable trigger user`); }
  });

  it("the page and the CSV's list find the matched payment by its customer, any case, and never the exception", async () => {
    const fin = await ctx("finance@straits-demo.example", SG);
    for (const search of ["Quillmere", "quillmere trading"]) {
      const pg = await merchantPaymentsPage(fin, { search }, { page: 1, pageSize: 50 });
      expect(pg.rows.map((r) => r.orderId), search).toEqual([hit.orderId]);
      expect((await listMerchantPayments(fin, { search })).map((r) => r.orderId), search).toEqual([hit.orderId]);
    }
    // the exception's customer is not named in its From column, so searching it finds nothing
    expect((await merchantPaymentsPage(fin, { search: "Quillmere Holdings" }, { page: 1, pageSize: 50 })).total).toBe(0);
    // the other searches still work as before
    expect((await merchantPaymentsPage(fin, { search: hit.orderId }, { page: 1, pageSize: 50 })).rows.map((r) => r.orderId)).toContain(hit.orderId);
  });

  it("keeps entity scope and the organisation: no one outside them finds the payment by its customer", async () => {
    const scopedEntity = a.entityId === hit.entityId ? b.entityId : a.entityId;
    const scoped: TenantContext = { ...(await ctx("finance@straits-demo.example", SG)), entityScope: [scopedEntity] };
    expect((await merchantPaymentsPage(scoped, { search: "Quillmere" }, { page: 1, pageSize: 50 })).total).toBe(0);
    expect((await listMerchantPayments(scoped, { search: "Quillmere" })).length).toBe(0);
    const other = await ctx("finance@dunehaven-demo.example", AE);
    expect((await merchantPaymentsPage(other, { search: "Quillmere" }, { page: 1, pageSize: 50 })).total).toBe(0);
  });
});
