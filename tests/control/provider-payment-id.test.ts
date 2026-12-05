/**
 * Regression (production, a live self-serve organisation): an orders file and a provider report v2 were brought into
 * reconciliation for ENT-SG-SYN, 30 invoices, 29 quotes/transfers and 3 payment links were written, yet every run
 * reported 0 payments. The provider report was mapped without Payment ID: normalise keeps a provider's payment only by
 * its payment ID, so none was written, the file's transfers are provider claims (never chain facts), and the engine
 * makes a record only for an order with a payment or an observed transfer. Now such a mapping is refused with a plain
 * message, and the upload page shows what bringing a file in did (added, already present, skipped, in conflict).
 * Through the services, against PostgreSQL, with the attached files (every value fictional) and the mappings used.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { accountFields, addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { uploadWorkspace } from "../../src/server/upload-ui";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { RecordingChainClient, recordingOf } from "../../src/lib/clearline/merchant/chain";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant";
import { droppedPayments, type Mapping } from "../../src/lib/clearline/mapping";

// An upload brought in before the rule: its mapping (no Payment ID) passes the check once, as it did in production
const legacy = vi.hoisted(() => ({ on: false }));
vi.mock("../../src/lib/clearline/mapping/mapping", async (orig) => {
  const m = await orig<typeof import("../../src/lib/clearline/mapping/mapping")>();
  return { ...m, validateMapping: (input: unknown, headers?: readonly string[]) => {
    const x = input as Mapping;
    if (!legacy.on || x.columns.payment_id) return m.validateMapping(input, headers);
    const r = m.validateMapping({ ...x, columns: { ...x.columns, payment_id: { header: "Payment ID" } } }, headers);
    return r.ok ? { ok: true as const, mapping: x } : r;
  } };
});

let s: LiveSeed;
let n = 0;
const key = () => `ppid-${++n}-${Date.now()}`;
const bytes = (f: string) => new Uint8Array(readFileSync(`tests/fixtures/kestrelbay/${f}`));
const SGT = { dateFormat: "dmy" as const, defaultUtcOffsetMinutes: 480 };

const ORDERS: Mapping = { fileType: "orders_invoices", columns: {
  order_id: { header: "Order ID" }, entity: { header: "Entity" }, invoice_amount: { header: "Amount" }, currency: { header: "Currency" },
  status: { header: "Status", statusValueMap: { open: "open" } }, issued_at: { header: "Issued (local)", ...SGT },
} };
/** The provider report v2 mapping as used in production: no Payment ID. */
const PROVIDER_AS_USED: Mapping["columns"] = {
  order_id: { header: "Order Ref" }, quote_id: { header: "Quote" }, payment_link_id: { header: "Payment Link" }, network: { header: "Chain" }, token_symbol: { header: "Asset" },
  token_contract: { derive: "network_and_symbol" }, deposit_address: { header: "Deposit Address" }, tx_hash: { header: "Tx Hash" }, sender: { header: "From" },
  quoted_token_amount: { header: "Amount Quoted" }, received_token_amount: { header: "Amount Received" }, credited_fiat: { header: "Credited (SGD)" }, currency: { constant: "SGD" },
  quote_rate: { header: "Quoted Rate" }, executed_rate: { header: "Rate" }, created_at: { header: "Created (SGT)", ...SGT }, expires_at: { header: "Quote Expires (SGT)", ...SGT },
  batch_id: { header: "Settled In" },
  status: { header: "Status", statusValueMap: { Completed: "paid", Paid: "paid", Overpaid: "overpaid", "Partially paid": "partially_paid", Underpaid: "partially_paid" } },
};

async function entitiesIn(orgId: string) {
  for (const [id, cur, tz, off] of [["ENT-SG-SYN", "SGD", "Asia/Singapore", 480], ["ENT-US-SYN", "USD", "UTC", 0]] as const) {
    const p = defaultPolicyFor(cur);
    await ownerDb().insert(t.merchantEntities).values({ orgId, id, name: `${id} (fictional)`, functionalCurrency: cur, ledger: "xero", timezone: tz, utcOffsetMinutes: off });
    await ownerDb().insert(t.merchantPolicy).values({ orgId, entityId: id, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
      writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
    await addTestBankAccount(ownerDb(), orgId, id, cur);
  }
}
const noChain = () => new RecordingChainClient(recordingOf([]), { now: "2026-11-21T00:00:00.000Z" });

async function create(c: TenantContext, fileType: "orders_invoices" | "provider_export", name: string) {
  return (await createUpload(c, { entityId: "ENT-SG-SYN", fileType, fileName: name, bytes: bytes(name), ...(await accountFields(c, "ENT-SG-SYN", fileType)) }, key())).upload.id;
}
async function bringIn(c: TenantContext, id: string, mapping: Mapping) {
  await setUploadMapping(c, id, { mapping }, key());
  const v = (await validateUpload(c, id, key())).body;
  await decideUpload(c, id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  return (await normaliseUpload(c, id, key())).body;
}

beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-ppid");
  for (const org of [s.orgs.a, s.orgs.b]) await entitiesIn(org);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("a provider report mapped without Payment ID (ENT-SG-SYN, production)", () => {
  it("is refused at mapping with a plain reason; mapped with Payment ID, the run has its payments", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const orders = await create(fin, "orders_invoices", "orders.csv");
    expect((await bringIn(fin, orders, ORDERS)).counts).toEqual({ created: 30, existing: 0, conflict: 0, skipped: 10 });

    const provider = await create(fin, "provider_export", "provider-report-v2.csv");
    const refused = await setUploadMapping(fin, provider, { mapping: { fileType: "provider_export", columns: PROVIDER_AS_USED } }, key()).then(() => null, (e: unknown) => e);
    expect(refused).toMatchObject({ status: 422 });
    expect(String((refused as Error).message)).toContain("Payment ID must be mapped");

    const body = await bringIn(fin, provider, { fileType: "provider_export", columns: { ...PROVIDER_AS_USED, payment_id: { header: "Payment ID" } } });
    expect(body.counts).toEqual({ created: 29, existing: 0, conflict: 0, skipped: 0 });

    const run = (await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: noChain() })).body;
    expect(run.records).toBeGreaterThan(0);
    expect(run.records).toBe(28); // every order the report names (SG-2611-00020 is paid in two parts)

    // the upload page's numbers: what bringing each file in did, kept after the page is left
    const o = (await uploadWorkspace(fin, orders)).upload, p = (await uploadWorkspace(fin, provider)).upload;
    expect(o.normalised?.rows).toEqual({ created: 30, existing: 0, conflict: 0, skipped: 10 });
    expect(p.normalised?.rows).toEqual({ created: 29, existing: 0, conflict: 0, skipped: 0 });
    expect(p.normalised?.targets.provider_payment_records).toBe(29);
  });
});

describe("the production state: a provider report already brought in without Payment ID", () => {
  it("shows no payments came in; a new export mapped with Payment ID brings them in, and the run has its payments", async () => {
    const fin = await liveCtx(s, "finance@live-b.example", "b");
    await bringIn(fin, await create(fin, "orders_invoices", "orders.csv"), ORDERS);
    legacy.on = true;
    const old = await create(fin, "provider_export", "provider-report-v2.csv");
    expect((await bringIn(fin, old, { fileType: "provider_export", columns: PROVIDER_AS_USED })).counts).toEqual({ created: 29, existing: 0, conflict: 0, skipped: 0 });
    legacy.on = false;
    // what production shows: every run, 0 payments
    expect((await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: noChain() })).body).toMatchObject({ status: "changed", records: 0 });
    const w = (await uploadWorkspace(fin, old)).upload;
    expect(w.normalised?.targets.provider_payment_records).toBeUndefined();

    expect(droppedPayments(w.mapping)).toBe(true); // the upload page says no payments came in, and what to do

    // the exact file again is refused; a new export of the report (other bytes), mapped with Payment ID, brings them in
    await expect(create(fin, "provider_export", "provider-report-v2.csv")).rejects.toMatchObject({ status: 409, code: "DUPLICATE_UPLOAD" });
    const fresh = await createUpload(fin, { entityId: "ENT-SG-SYN", fileType: "provider_export", fileName: "provider-report-v2 (new export).csv",
      bytes: new TextEncoder().encode(readFileSync("tests/fixtures/kestrelbay/provider-report-v2.csv", "utf8").replace(/\r\n/g, "\n")) }, key());
    const body = await bringIn(fin, fresh.upload.id, { fileType: "provider_export", columns: { ...PROVIDER_AS_USED, payment_id: { header: "Payment ID" } } });
    expect(body.counts.created).toBe(29); // each row adds its payment (its quote, link and claimed transfer were already present)
    expect((await uploadWorkspace(fin, fresh.upload.id)).upload.normalised?.targets.provider_payment_records).toBe(29);
    expect((await runReconciliation(fin, "ENT-SG-SYN", key(), { chain: noChain() })).body).toMatchObject({ status: "changed", records: 28 });
  });
});
