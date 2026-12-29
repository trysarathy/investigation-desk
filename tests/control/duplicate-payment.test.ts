/**
 * v4 M2 (B106): "Duplicate payment" against PostgreSQL 16. The engine still decides "Overpaid"; the read models (the
 * exception queue, the Exceptions view and the close cockpit) name the type from the stored match record and the
 * entity's own tolerance band. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { closeCockpitView, runReconciliation } from "../../src/server/merchant";
import { exceptionQueue } from "../../src/server/exception-queue";
import { exceptionsView } from "../../src/server/merchant-ui";
import { DUPLICATE_PAYMENT_TYPE, OVERPAYMENT_RULES } from "../../src/lib/clearline/merchant/duplicate-payment";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext;
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
let target: { orderId: string; entityId: string; month: string; exceptionId: string };

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `dup-${e}-${Date.now()}`);
  const over = await run(sql`select m.order_id, i.entity_id, to_char(i.issued_at, 'YYYY-MM') as month, x.id as ex_id, m.rule_id
    from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
    join recon_exceptions x on x.org_id = m.org_id and x.order_id = m.order_id
    where m.org_id = ${seed.orgs.sg} and m.rule_id in ('M4.tolerance.overpayment', 'M4.tolerance.overpayment_beyond_band') order by m.order_id limit 1`);
  expect(over.length, "the seed has an overpaid invoice with an exception").toBe(1);
  target = { orderId: String(over[0].order_id), entityId: String(over[0].entity_id), month: String(over[0].month), exceptionId: String(over[0].ex_id) };
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

/** Rewrites the stored record as if the customer had sent the same transfer twice, each copy credited `credit`. */
async function paidTwice(credit: "invoice" | "half") {
  const org = seed.orgs.sg, o = target.orderId;
  const [m] = await run(sql`select chain, provider, ledger from match_records where org_id = ${org} and order_id = ${o}`);
  const chain = m.chain as { transfers: Record<string, unknown>[] }, provider = m.provider as { records: Record<string, unknown>[] };
  const amount = BigInt((m.ledger as { invoice: { amountMinor: string } }).invoice.amountMinor);
  const first = chain.transfers[0], rec = provider.records[0] ?? { providerPaymentId: "PAY-DUP", statusClaim: "paid", executedRate: "1", ref: {} };
  const copy = (n: number) => ({ ...rec, providerPaymentId: `${String(rec.providerPaymentId)}-${n}`, receivedBaseUnits: first.amountBaseUnits, creditedMinor: String(credit === "invoice" ? amount : amount / 2n) });
  const newChain = { ...chain, transfers: [first, { ...first, txHash: `0xdup${o}` }] }, newProvider = { ...provider, records: [copy(1), copy(2)] };
  await run(sql`update match_records set chain = ${JSON.stringify(newChain)}::jsonb, provider = ${JSON.stringify(newProvider)}::jsonb where org_id = ${org} and order_id = ${o}`);
}

describe("Duplicate payment", () => {
  it("an overpaid invoice paid once stays 'Overpaid'", async () => {
    const q = await exceptionQueue(ops);
    const row = q.exceptions.find((e) => e.id === target.exceptionId)!;
    expect(OVERPAYMENT_RULES.has(row.type)).toBe(true);
  });

  it("two identical transfers that each pay the invoice read 'Duplicate payment' in every view", async () => {
    await paidTwice("invoice");
    expect((await exceptionQueue(ops)).exceptions.find((e) => e.id === target.exceptionId)).toMatchObject({ type: DUPLICATE_PAYMENT_TYPE, suggestion: { label: "Refund the second payment of 145.80 SGD" } });
    expect((await exceptionsView(ops)).exceptions.find((e) => e.id === target.exceptionId)?.type).toBe(DUPLICATE_PAYMENT_TYPE);
    const c = await closeCockpitView(ops, target.entityId, target.month);
    expect(c.exceptionsByType.find((g) => g.type === DUPLICATE_PAYMENT_TYPE)?.ids).toContain(target.exceptionId);
    expect(c.attention.find((a) => a.exceptionId === target.exceptionId)?.typeLabel).toBe("Duplicate payment");
  });

  it("two identical halves are not a duplicate", async () => {
    await paidTwice("half");
    const row = (await exceptionQueue(ops)).exceptions.find((e) => e.id === target.exceptionId)!;
    expect(row.type).not.toBe(DUPLICATE_PAYMENT_TYPE);
  });
});
