/**
 * A2: each run listed every deposit address from a day before its order to now, so the window, and the number of
 * chain requests, grew every day (on a free-tier provider that takes minutes per address). Now an address listed in
 * full is listed again only from that listing's time, less a 2-hour overlap; a transfer stored before it was final is
 * read again by its transaction hash, so moving the window never leaves it unfinished.
 * Through the services, against PostgreSQL, with the attached fictional files.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { accountFields, addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { LISTED_OVERLAP_MS } from "../../src/server/chain-verify";
import { USDT_ETHEREUM, type ChainTransferFact, type VerifyChainClient } from "../../src/lib/clearline/merchant/chain";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `a2-${++n}-${Date.now()}`;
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

beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-a2");
  for (const [id, cur, tz, off] of [["ENT-SG-SYN", "SGD", "Asia/Singapore", 480], ["ENT-US-SYN", "USD", "UTC", 0]] as const) {
    const p = defaultPolicyFor(cur);
    await ownerDb().insert(t.merchantEntities).values({ orgId: s.orgs.a, id, name: `${id} (fictional)`, functionalCurrency: cur, ledger: "xero", timezone: tz, utcOffsetMinutes: off });
    await ownerDb().insert(t.merchantPolicy).values({ orgId: s.orgs.a, entityId: id, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
      writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
    await addTestBankAccount(ownerDb(), s.orgs.a, id, cur);
  }
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

/** A live chain that answers at once; records each listing's window and each transaction read. One Ethereum address
 *  receives a transfer that is not final yet on the first run (`pendingTx`). */
function spyChain(pendingTx?: string) {
  const listings: { network: string; address: string; fromMs: number; toMs: number }[] = [];
  const txReads: string[] = [];
  let given = false;
  const client: VerifyChainClient = {
    mode: "live",
    incoming: async (network, address, fromMs, toMs) => {
      listings.push({ network, address, fromMs, toMs });
      const transfers: ChainTransferFact[] = [];
      if (pendingTx && !given && network === "ethereum") {
        given = true;
        transfers.push({ network: "ethereum", txHash: pendingTx, logIndex: 0, tokenContract: USDT_ETHEREUM, symbol: "USDT", from: "0x00000000000000000000000000000000000000aa", to: address,
          amountBaseUnits: 1_000_000n, decimals: 6, blockNumber: 24_000_000n, timestamp: new Date(toMs - 3 * 3_600_000).toISOString(), confirmations: 3n, finalised: false, evidence: [] });
      }
      return { status: "ok", transfers, nonMatching: [], unresolved: [], evidence: [] };
    },
    transfer: async (_network, txHash) => { txReads.push(txHash); return { status: "ok", transfers: [], nonMatching: [], evidence: [] }; },
  };
  return { client, listings, txReads };
}

const T1 = new Date("2026-12-01T00:00:00.000Z");
const T2 = new Date("2026-12-02T00:00:00.000Z");

describe("a later run lists each address from its last full listing, not from the order date again (ENT-SG-SYN)", () => {
  it("re-reads only the blocks since (with a 2-hour overlap); a transfer not final yet is read again by its hash", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await bringIn(fin, "orders_invoices", "orders.csv", ORDERS);
    await bringIn(fin, "provider_export", "provider-report-v2.csv", PROVIDER);
    const pendingTx = `0x${"ab".repeat(32)}`;

    const first = spyChain(pendingTx);
    await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: first.client, now: T1 });
    expect(first.listings.length).toBeGreaterThan(0);
    expect(first.listings.every((l) => l.fromMs < T1.getTime() - 2 * 86_400_000)).toBe(true); // the first listing starts at the order
    expect(first.txReads).not.toContain(pendingTx);

    const second = spyChain();
    await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: second.client, now: T2 });
    // every address again, each only from the first run's time less the overlap
    expect(second.listings.map((l) => `${l.network}|${l.address}`).sort()).toEqual(first.listings.map((l) => `${l.network}|${l.address}`).sort());
    expect(second.listings.every((l) => l.fromMs === T1.getTime() - LISTED_OVERLAP_MS && l.toMs === T2.getTime())).toBe(true);
    // the transfer stored as not final is read by its hash, so it can still become final
    expect(second.txReads).toContain(pendingTx);
  }, 120_000);
});
