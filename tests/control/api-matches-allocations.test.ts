/**
 * v4 M5 (B123) against PostgreSQL 16: a match two people approve by hand (allocations) is sent as `payment.matched` with
 * status approved_allocation, and GET /v1/matches shows it as approved_allocations, so the receiver finds what the event
 * names. The run's own decision is not rewritten. A rejected set sends nothing. Fictional data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { runReconciliation } from "../../src/server/merchant";
import { decideMerchantApproval } from "../../src/server/merchant-ui";
import { saveAllocationDraft, submitAllocations } from "../../src/server/allocations";
import { apiMatches } from "../../src/server/api-v1";
import { createWebhook } from "../../src/server/webhooks";
import { receiptId } from "../../src/lib/clearline/merchant/receipt";
import { USDT, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

const ENT = "ENT-SG-01", WALLET = "TFictionaLTreasuryNotARea222222222", AT = "2026-11-24T02:05:00.000Z";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext, approver: TenantContext, admin: TenantContext, n = 0;
const key = () => `am-key-${++n}-${Date.now()}`;
const ctx = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const own = (q: ReturnType<typeof sql>) => ownerDb().execute(q);
const queued = async () => (await own(sql`select record_id, record_status, entity_id from webhook_deliveries where org_id = ${seed.orgs.sg} and event_type = 'payment.matched' and record_status = 'approved_allocation' order by record_id`)).rows;

async function receive(tag: string, amount: string): Promise<string> {
  const x = transfer(USDT, tag, WALLET, walletAddress("tron", `FICT_CUST_${tag}`), amount, AT, 9_300_000 + ++n);
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, ENT, { transfers: [x] }, { chainSource: "seed_fictional" }));
  await own(sql`update chain_transfers set entity_id = ${ENT} where org_id = ${seed.orgs.sg} and tx_hash = ${x.txHash}`);
  return receiptId(x);
}
const invoice = (id: string, minor: bigint) => own(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values (${seed.orgs.sg}, ${id}, ${ENT}, ${minor}, 'SGD', 'open', '2026-11-20T02:00:00Z')`);
async function submit(id: string, orderId: string, amount: string) {
  await saveAllocationDraft(ops, id, { allocations: [{ orderId, amount }] }, key());
  return (await submitAllocations(ops, id, key())).body;
}
const decide = (r: { requestId: string; payloadSha256: string }, decision: "approve" | "reject") =>
  decideMerchantApproval(approver, r.requestId, { decision, reason: "The customer's email names this transfer.", payloadSha256: r.payloadSha256 }, key());
const match = async (orderId: string) => (await apiMatches(approver, new URLSearchParams({ limit: "100" }))).data.find((m) => m.id === orderId);

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  ops = await ctx("ops@straits-demo.example"); approver = await ctx("approver@straits-demo.example"); admin = await ctx("admin@straits-demo.example");
  await own(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${ENT}, 'tron', ${WALLET}, 'Fictional treasury')`);
  await createWebhook(admin, { url: "https://ops.example.com/hooks/clearline", events: ["payment.matched"] }, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("a match two people approve", () => {
  it("is not sent, and not in /v1/matches, while it waits for the second person or is rejected", async () => {
    const id = await receive("AM-REJ", "1111"); await invoice("INV-AM-REJ", 149_985n);
    await runReconciliation(ops, ENT, key());
    const r = await submit(id, "INV-AM-REJ", "1499.85");
    expect(await queued()).toEqual([]);
    await decide(r, "reject");
    expect(await queued()).toEqual([]);
    expect(await match("INV-AM-REJ")).toBeUndefined();
  });

  it("is sent once as payment.matched (approved_allocation), and /v1/matches shows what was approved", async () => {
    const id = await receive("AM-OK", "1111"); await invoice("INV-AM-OK", 149_985n);
    await runReconciliation(ops, ENT, key());
    expect(await match("INV-AM-OK")).toBeUndefined(); // no run decided it
    await decide(await submit(id, "INV-AM-OK", "1499.85"), "approve");
    expect(await queued()).toEqual([{ record_id: "INV-AM-OK", record_status: "approved_allocation", entity_id: ENT }]);
    const after = await match("INV-AM-OK");
    expect(after).toMatchObject({ status: "matched", confidence: "high", rule_id: "M4.split.manual", invoice_amount: "1499.85", credited_amount: "1499.85", open_amount: "0.00",
      reason_facts: ["Approved by a second person"], transfer_ids: [id.replace(/^onchain:/, "")], settled: false });
    expect(after?.reason).toContain("a different Approver approved it");
    expect(after?.approved_allocations).toMatchObject({ status: "paid", amount: "1499.85", payment_ids: [id] });
    expect(Date.parse(after!.approved_allocations!.approved_at)).not.toBeNaN();
  });

  it("a part payment says part_paid, with the amount approved so far", async () => {
    const id = await receive("AM-PART", "500"); await invoice("INV-AM-PART", 149_985n);
    await runReconciliation(ops, ENT, key());
    await decide(await submit(id, "INV-AM-PART", "675.00"), "approve");
    expect(await match("INV-AM-PART")).toMatchObject({ status: "suggested_for_review", open_amount: "824.85", approved_allocations: { status: "part_paid", amount: "675.00" } });
    // the status filter and the cursor see it too
    const page = await apiMatches(approver, new URLSearchParams({ status: "suggested_for_review", limit: "100" }));
    expect(page.data.map((m) => m.id)).toContain("INV-AM-PART");
    expect(page.data.map((m) => m.id)).not.toContain("INV-AM-OK");
    const ids: string[] = [];
    for (let cursor: string | null = null, i = 0; i < 20; i++) {
      const p = await apiMatches(approver, new URLSearchParams({ limit: "1", ...(cursor ? { cursor } : {}) }));
      ids.push(...p.data.map((m) => m.id)); cursor = p.next_cursor; if (!cursor) break;
    }
    expect(ids).toEqual(expect.arrayContaining(["INV-AM-OK", "INV-AM-PART"]));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  });

  it("stops showing when the chain takes the transfer back", async () => {
    await own(sql`update chain_transfers set finalised = false where org_id = ${seed.orgs.sg} and tx_hash like ${"%AM-PART%"}`);
    expect(await match("INV-AM-PART")).toBeUndefined();
  });
});
