/**
 * v4 M3b: the Reconciliation workbench's read model against PostgreSQL 16. It lists a transfer only while no closed
 * match uses it, never shows another organisation's or an out-of-scope entity's rows, and changes nothing.
 * Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { runReconciliation } from "../../src/server/merchant";
import { reconciliationWorkbench } from "../../src/server/workbench";
import { invoicesList } from "../../src/server/invoices";
import { USDT, depositAddress, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const extra = transfer(USDT, "UR-WB", depositAddress(USDT, "BK-24817"), walletAddress("tron", "FICT_UR_WB_SENDER"), "12.34", "2026-11-24T02:05:00.000Z", 9_100_000);
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, "ENT-SG-01", { transfers: [extra] }, { chainSource: "seed_fictional" }));
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(ops, e, `wb-${e}-${Date.now()}`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("reconciliation workbench", () => {
  it("lists every transfer no closed match uses, and no other", async () => {
    const v = await reconciliationWorkbench(ops);
    const closed = new Set((await rows(sql`select x->>'txHash' as h from match_records m cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${seed.orgs.sg} and decision in ('matched','matched_with_difference')`)).map((r) => r.h));
    expect(closed.size).toBeGreaterThan(0);
    expect(v.payments.length).toBeGreaterThan(0);
    expect(v.payments.filter((p) => closed.has(p.txHash))).toEqual([]);
    const ur = v.payments.find((p) => p.txHash.includes("UR-WB"))!;
    expect(ur).toMatchObject({ claimOrderId: "BK-24817", receipt: true, symbol: "USDT", baseUnits: "12340000" });
    expect(ur).toMatchObject({ creditedMinor: "1666", currency: "SGD" }); // 12.34 at the recorded 1.35, never 12.34 from a peg
    expect(ur.exceptionId).toMatch(/^EX-UR-/); // a person can open whose it is
    expect(v.suggestions.find((s) => s.key === ur.key)).toMatchObject({ orderId: "BK-24817", type: "underpaid", reason: expect.stringContaining("Amount far from the open balance") });
  });

  it("counts each open invoice's approved payments exactly as the database holds them (B211)", async () => {
    const v = await reconciliationWorkbench(ops);
    const n = new Map((await rows(sql`select order_id o, count(*)::int c from payment_allocations where org_id = ${seed.orgs.sg} and status = 'approved' group by order_id`)).map((r) => [r.o as string, r.c as number]));
    expect(v.invoices.length).toBeGreaterThan(0);
    for (const i of v.invoices) expect(i.paidParts, i.orderId).toBe(n.get(i.orderId) ?? 0);
    for (const x of v.suggestions) if (x.part) expect(x.part.n, x.orderId).toBe((n.get(x.orderId) ?? 0) + 1);
  });

  it("names a further part when an approved payment already pays part of the invoice (B211)", async () => {
    const before = await reconciliationWorkbench(ops);
    const target = before.invoices.find((i) => i.entityId === "ENT-SG-01" && i.currency === "SGD" && i.openMinor !== null && BigInt(i.openMinor) >= 1000n && i.paidParts === 0)!;
    expect(target).toBeDefined();
    const half = BigInt(target.openMinor!) / 2n, db = ownerDb();
    const ur = before.payments.find((p) => p.txHash.includes("UR-WB"))!, log = Number(ur.key.split("|")[2]);
    expect(ur.paymentId).toBe(`onchain:tron:${ur.txHash}:${log}`);
    // test-only fixture: an approved receipt allocation for half the invoice, written directly (the approval flow has its own tests)
    await db.execute(sql`alter table payment_allocations disable trigger user`);
    await db.execute(sql`insert into payment_allocations (org_id, entity_id, provider_payment_id, order_id, amount_minor, currency, rule_id, explanation, status, created_by, approved_by, approved_at, approval_request_id,
        receipt_network, receipt_tx_hash, receipt_log_index, value_rate, value_rate_source, value_rate_at)
      values (${seed.orgs.sg}, 'ENT-SG-01', ${ur.paymentId}, ${target.orderId}, ${half}, 'SGD', 'M4.split.manual', 'test fixture', 'approved',
        ${seed.users["ops@straits-demo.example"]}, ${seed.users["approver@straits-demo.example"]}, now(), '00000000-0000-4000-8000-00000000b211', 'tron', ${ur.txHash}, ${log}, 1.35, 'test', now())`);
    await db.execute(sql`alter table payment_allocations enable trigger user`);
    try {
      const after = await reconciliationWorkbench(ops);
      expect(after.invoices.find((i) => i.orderId === target.orderId)).toMatchObject({ paidParts: 1, openMinor: (BigInt(target.openMinor!) - half).toString() });
      for (const x of after.suggestions.filter((y) => y.orderId === target.orderId)) expect(x.part?.n).toBe(2);
    } finally {
      await db.execute(sql`alter table payment_allocations disable trigger user`);
      await db.execute(sql`delete from payment_allocations where org_id = ${seed.orgs.sg} and provider_payment_id = ${ur.paymentId}`);
      await db.execute(sql`alter table payment_allocations enable trigger user`);
    }
  });

  it("lists exactly the open invoices whose match is not closed", async () => {
    const v = await reconciliationWorkbench(ops);
    const want = (await rows(sql`select i.order_id from invoices i left join match_records m on m.org_id = i.org_id and m.order_id = i.order_id where i.org_id = ${seed.orgs.sg} and i.status = 'open' and coalesce(m.decision,'') not in ('matched','matched_with_difference')`)).map((r) => r.order_id).sort();
    expect(v.invoices.map((i) => i.orderId).sort()).toEqual(want);
    for (const s of v.suggestions) expect(want).toContain(s.orderId);
  });

  it("shows each open invoice's customer and due date exactly as the Invoices screen does (B205)", async () => {
    const v = await reconciliationWorkbench(ops);
    const list = new Map((await invoicesList(ops)).map((i) => [i.orderId, { customer: i.customer, dueOn: i.dueOn }]));
    expect(v.invoices.length).toBeGreaterThan(0);
    for (const i of v.invoices) expect({ customer: i.customer, dueOn: i.dueOn }, i.orderId).toEqual(list.get(i.orderId));
  });

  it("names a sender only by the one customer it paid in a closed match of the same entity (B206)", async () => {
    const v = await reconciliationWorkbench(ops);
    const paid = (await rows(sql`select i.entity_id e, x->>'network' n, x->>'from' f, i.order_id o from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
      cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${seed.orgs.sg} and m.decision in ('matched','matched_with_difference')`));
    const customers = new Map((await invoicesList(ops)).map((i) => [i.orderId, i.customer]));
    const norm = (n: string, a: string) => (n === "tron" || n === "solana" ? a : a.toLowerCase());
    for (const p of v.payments) {
      const before = new Set(paid.filter((r) => r.e === p.entityId && r.n === p.network && norm(p.network, String(r.f)) === norm(p.network, p.from)).map((r) => customers.get(String(r.o)) ?? null));
      expect(p.counterparty ?? null, p.key).toBe(before.size === 1 ? [...before][0] : null);
    }
    const ur = v.payments.find((p) => p.txHash.includes("UR-WB"))!;
    expect(ur.counterparty).toBeNull(); // a new sender is "Unknown", never a guess
  });

  it("names a new payment from an address that already paid a named customer, and only in that entity (B206)", async () => {
    // test-only fixture: the seed's invoices name no customer, and the database writes a customer once, with the invoice
    const [m] = await rows(sql`select i.entity_id e, x->>'from' f, i.order_id o from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
      cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${seed.orgs.sg} and m.decision = 'matched' and x->>'network' = 'tron' order by i.order_id limit 1`);
    const db = ownerDb();
    await db.execute(sql`alter table invoices disable trigger user`);
    await db.execute(sql`update invoices set customer = 'Lumen Retail (fictional)' where org_id = ${seed.orgs.sg} and order_id = ${m.o}`);
    await db.execute(sql`alter table invoices enable trigger user`);
    const again = (tag: string) => transfer(USDT, tag, walletAddress("tron", `FICT_${tag}_TO`), String(m.f), "5.00", "2026-11-25T02:05:00.000Z", 9_200_000);
    await db.transaction((tx) => writeIngested(tx, seed.orgs.sg, String(m.e), { transfers: [again("WB-KNOWN")] }, { chainSource: "seed_fictional" }));
    const other = String(m.e) === "ENT-SG-01" ? "ENT-SG-02" : "ENT-SG-01";
    await db.transaction((tx) => writeIngested(tx, seed.orgs.sg, other, { transfers: [again("WB-OTHER-ENT")] }, { chainSource: "seed_fictional" }));
    const v = await reconciliationWorkbench(ops);
    expect(v.payments.find((p) => p.txHash.includes("WB-KNOWN"))!.counterparty).toBe("Lumen Retail (fictional)");
    expect(v.payments.find((p) => p.txHash.includes("WB-OTHER-ENT"))!.counterparty).toBeNull();
  });

  it("says where open invoices were read from and when, from the upload that brought them in (B208)", async () => {
    const before = await reconciliationWorkbench(ops);
    const [a, b] = before.invoices.filter((i) => i.entityId === "ENT-SG-01");
    expect(a && b).toBeTruthy();
    // the sample organisation takes no uploads (check_upload), so the two rows are written as a superuser with triggers off
    const su = new Client({ connectionString: process.env.CLEARLINE_TEST_SUPER_URL ?? process.env.CLEARLINE_TEST_OWNER_URL!.replace(/\/\/[^@]+@/, "//postgres@") });
    await su.connect();
    try {
      await su.query("begin"); await su.query("set local session_replication_role = replica");
      const up = async (name: string, type: string, at: string) => (await su.query(`insert into uploads (org_id, entity_id, file_type, file_format, original_name, byte_size, content_sha256, encrypted, uploaded_by, delete_after, created_at)
        values ($1, 'ENT-SG-01', $2, 'csv', $3, 10, $4, false, $5, now() + interval '30 days', $6::timestamptz) returning id`, [seed.orgs.sg, type, name, createHash("sha256").update(`wb-src-${name}`).digest("hex"), seed.users["ops@straits-demo.example"], at])).rows[0].id as string;
      const pull = await up("Xero demo company invoices 2026-12-26.csv", "ledger_invoices", "2026-12-26T00:59:00Z");
      const file = await up("orders.csv", "orders_invoices", "2026-12-25T00:00:00Z");
      await su.query("update invoices set upload_id = $1 where org_id = $2 and order_id = $3", [pull, seed.orgs.sg, a.orderId]);
      await su.query("update invoices set upload_id = $1 where org_id = $2 and order_id = $3", [file, seed.orgs.sg, b.orderId]);
      await su.query("commit");
    } finally { await su.end(); }
    const v = await reconciliationWorkbench(ops);
    expect(v.invoices.find((i) => i.orderId === a.orderId)!.source).toEqual({ kind: "xero", at: "2026-12-26T00:59:00.000Z" });
    expect(v.invoices.find((i) => i.orderId === b.orderId)!.source).toEqual({ kind: "invoice_file", at: "2026-12-25T00:00:00.000Z" });
    // an invoice no file brought in (here the seed's) says nothing about a source
    expect(v.invoices.filter((i) => ![a.orderId, b.orderId].includes(i.orderId) && i.source)).toEqual([]);
  });

  it("keeps a scoped member to their entities, and changes nothing", async () => {
    const count = () => rows(sql`select (select count(*) from audit_events) a, (select count(*) from payment_allocations) p, (select count(*) from match_records) m`);
    const before = await count();
    const v = await reconciliationWorkbench({ ...ops, entityScope: ["ENT-SG-02"] });
    expect(v.entities.map((e) => e.id)).toEqual(["ENT-SG-02"]);
    expect([...v.payments, ...v.invoices].filter((x) => x.entityId !== "ENT-SG-02")).toEqual([]);
    expect(await count()).toEqual(before);
  });
});
