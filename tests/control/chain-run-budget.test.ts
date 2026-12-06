/**
 * Production (Vercel Hobby, live chain reads, Ethereum key only): "Run reconciliation" for ENT-SG-SYN returned 504
 * every time; the chain reads had no deadline. Now a run's chain reads share a budget: with a chain that never answers,
 * the run still completes in about the budget, reconciles everything it holds, stores each unread address or
 * transaction as "chain unavailable — retried next run", and the next run reads them again.
 * Through the services, against PostgreSQL, with the attached fictional files (orders and provider report v2).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { accountFields, addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { CHAIN_RETRIED_NEXT_RUN, type VerifyChainClient } from "../../src/lib/clearline/merchant/chain";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `budget-${++n}-${Date.now()}`;
const SGT = { dateFormat: "dmy" as const, defaultUtcOffsetMinutes: 480 };
const ORDERS: Mapping = { fileType: "orders_invoices", columns: {
  order_id: { header: "Order ID" }, entity: { header: "Entity" }, invoice_amount: { header: "Amount" }, currency: { header: "Currency" },
  status: { header: "Status", statusValueMap: { open: "open" } }, issued_at: { header: "Issued (local)", ...SGT },
} };
const PROVIDER: Mapping = { fileType: "provider_export", columns: {
  order_id: { header: "Order Ref" }, quote_id: { header: "Quote" }, payment_id: { header: "Payment ID" }, payment_link_id: { header: "Payment Link" }, network: { header: "Chain" },
  token_symbol: { header: "Asset" }, token_contract: { derive: "network_and_symbol" }, deposit_address: { header: "Deposit Address" }, tx_hash: { header: "Tx Hash" }, sender: { header: "From" },
  quoted_token_amount: { header: "Amount Quoted" }, received_token_amount: { header: "Amount Received" }, credited_fiat: { header: "Credited (SGD)" }, currency: { constant: "SGD" },
  quote_rate: { header: "Quoted Rate" }, executed_rate: { header: "Rate" }, created_at: { header: "Created (SGT)", ...SGT }, expires_at: { header: "Quote Expires (SGT)", ...SGT },
  batch_id: { header: "Settled In" },
  status: { header: "Status", statusValueMap: { Completed: "paid", Paid: "paid", Overpaid: "overpaid", "Partially paid": "partially_paid", Underpaid: "partially_paid" } },
} };

async function bringIn(c: TenantContext, fileType: "orders_invoices" | "provider_export", name: string, mapping: Mapping) {
  const up = await createUpload(c, { entityId: "ENT-SG-SYN", fileType, fileName: name, bytes: new Uint8Array(readFileSync(`tests/fixtures/kestrelbay/${name}`)), ...(await accountFields(c, "ENT-SG-SYN", fileType)) }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}

/** A live chain that never answers (an endpoint that hangs); counts the reads asked of it. */
function hangingChain() {
  const asked = { incoming: 0, transfer: 0 };
  const client: VerifyChainClient = {
    mode: "live",
    incoming: () => { asked.incoming++; return new Promise(() => {}); },
    transfer: () => { asked.transfer++; return new Promise(() => {}); },
  };
  return { client, asked };
}

beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-budget");
  for (const [id, cur, tz, off] of [["ENT-SG-SYN", "SGD", "Asia/Singapore", 480], ["ENT-US-SYN", "USD", "UTC", 0]] as const) {
    const p = defaultPolicyFor(cur);
    await ownerDb().insert(t.merchantEntities).values({ orgId: s.orgs.a, id, name: `${id} (fictional)`, functionalCurrency: cur, ledger: "xero", timezone: tz, utcOffsetMinutes: off });
    await ownerDb().insert(t.merchantPolicy).values({ orgId: s.orgs.a, entityId: id, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
      writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
    await addTestBankAccount(ownerDb(), s.orgs.a, id, cur);
  }
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("a live run whose chain does not answer (ENT-SG-SYN, 29 payments)", () => {
  it("finishes within its chain budget, stores what it could not read as retried next run, and reads it again next run", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await bringIn(fin, "orders_invoices", "orders.csv", ORDERS);
    await bringIn(fin, "provider_export", "provider-report-v2.csv", PROVIDER);

    const chain = hangingChain();
    const budget = { totalMs: 1_500, callMs: 250 };
    const t0 = Date.now();
    const run = (await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: chain.client, chainBudget: budget })).body;
    const took = Date.now() - t0;
    expect(took).toBeLessThan(budget.totalMs + 10_000); // the chain part is bounded by the budget; the rest is database work
    expect(run).toMatchObject({ status: "changed", records: 28 }); // every payment reconciled (as chain data unavailable)
    expect(chain.asked.incoming + chain.asked.transfer).toBeGreaterThan(0);

    const reads = await withTenant({ userId: fin.userId, orgId: fin.orgId }, (tx) => tx.select().from(t.chainReads).where(and(eq(t.chainReads.orgId, fin.orgId), eq(t.chainReads.entityId, "ENT-SG-SYN"))), { read: true });
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((r) => r.status === "unavailable" && r.reason?.startsWith(CHAIN_RETRIED_NEXT_RUN))).toBe(true);
    expect(reads.some((r) => r.reason?.includes("were used up"))).toBe(true); // reads not attempted once the budget was spent

    // the next run reads the chain again (nothing unavailable is cached)
    const again = hangingChain();
    const r2 = (await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: again.client, chainBudget: budget })).body;
    expect(again.asked.incoming + again.asked.transfer).toBeGreaterThan(0);
    expect(r2.records).toBe(28);
  }, 60_000);
});
