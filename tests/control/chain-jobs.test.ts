/**
 * A1: "Run reconciliation" with the live chain on returned HTTP 504 in production (the chain reads ran inside the
 * request). Now the request queues a background job and answers 202 at once; the job reads the chain in slices (each
 * within the slice's time, each address and transaction once per run), then reconciles; members see "Checking chain…"
 * until it is done. Without the live chain nothing changes: the run happens in the request.
 * Through the services and the jobs login, against PostgreSQL, with the attached fictional files.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { closeJobs, closeOwner, jobsDb, ownerDb, resetAndSeed } from "./harness";
import { accountFields, addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { startReconciliation } from "../../src/server/merchant";
import { reconcileHandler } from "../../src/server/jobs";
import { driveJob } from "../../src/server/job-advance";
import { openChainChecks } from "../../src/server/job-queue";
import { CHAIN_RETRIED_NEXT_RUN, RecordingChainClient, recordingOf, type VerifyChainClient } from "../../src/lib/clearline/merchant/chain";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `a1-${++n}-${Date.now()}`;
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
  s = await seedLiveMerchants(ownerDb(), "-a1");
  for (const [id, cur, tz, off] of [["ENT-SG-SYN", "SGD", "Asia/Singapore", 480], ["ENT-US-SYN", "USD", "UTC", 0]] as const) {
    const p = defaultPolicyFor(cur);
    await ownerDb().insert(t.merchantEntities).values({ orgId: s.orgs.a, id, name: `${id} (fictional)`, functionalCurrency: cur, ledger: "xero", timezone: tz, utcOffsetMinutes: off });
    await ownerDb().insert(t.merchantPolicy).values({ orgId: s.orgs.a, entityId: id, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
      writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
    await addTestBankAccount(ownerDb(), s.orgs.a, id, cur);
  }
});
afterAll(async () => { await closeDatabase(); await closeOwner(); await closeJobs(); });

/** A live chain that answers every read after a delay (nothing arrived yet); counts the reads asked of it. */
function slowChain(ms: number) {
  const asked = { incoming: 0, transfer: 0 };
  const wait = () => new Promise((r) => setTimeout(r, ms));
  const client: VerifyChainClient = {
    mode: "live",
    incoming: async () => { asked.incoming++; await wait(); return { status: "ok", transfers: [], nonMatching: [], unresolved: [], evidence: [] }; },
    transfer: async () => { asked.transfer++; await wait(); return { status: "ok", transfers: [], nonMatching: [], evidence: [] }; },
  };
  return { client, asked };
}

describe("Run reconciliation with the live chain on (ENT-SG-SYN, 29 payments)", () => {
  it("answers at once with a background job; the job reads the chain in slices, each target once, then reconciles", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await bringIn(fin, "orders_invoices", "orders.csv", ORDERS);
    await bringIn(fin, "provider_export", "provider-report-v2.csv", PROVIDER);

    const chain = slowChain(50);
    const t0 = Date.now();
    const started = await startReconciliation(fin, "ENT-SG-SYN", key(), { chain: chain.client });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(started).toMatchObject({ status: 202, background: true, body: { kind: "reconcile", status: "queued" } });
    expect(chain.asked.incoming + chain.asked.transfer).toBe(0); // no chain read inside the request
    if (!started.background) throw new Error("expected a background run");
    const jobId = String(started.body.jobId);
    const runsBefore = await ownerDb().select().from(t.reconciliationRuns).where(eq(t.reconciliationRuns.orgId, fin.orgId));
    expect(runsBefore).toHaveLength(0);
    // members see "Checking chain…" for the entity until the job is done
    expect((await openChainChecks(fin)).map((c) => [c.jobId, c.entityId])).toEqual([[jobId, "ENT-SG-SYN"]]);

    // the job, driven as the host would (route after(), the page, the daily cron), with a small slice budget
    const handlers = { reconcile: reconcileHandler(jobsDb(), { chain: chain.client, budget: { totalMs: 1_000, callMs: 500 } }) };
    expect(await driveJob(jobsDb(), jobId, { handlers, deadlineMs: 120_000 })).toBe("done");
    const [job] = await ownerDb().select().from(t.jobs).where(eq(t.jobs.id, jobId));
    const result = job.result as { targets: number; read: number; slices: number };
    expect(job).toMatchObject({ status: "done", stage: "done" });
    expect(result.slices).toBeGreaterThan(1); // more than one slice: no single request had to read the whole chain
    expect(result.read).toBe(result.targets);
    // each address and transaction answered once; a read the slice's end cut off is asked again (at most one per slice)
    const asked = chain.asked.incoming + chain.asked.transfer;
    expect(asked).toBeGreaterThanOrEqual(result.targets);
    expect(asked).toBeLessThanOrEqual(result.targets + result.slices);
    expect(job.attempts).toBeLessThanOrEqual(1); // slices never use up the job's retries

    const [run] = await ownerDb().select().from(t.reconciliationRuns).where(eq(t.reconciliationRuns.id, job.runId!));
    expect(run).toMatchObject({ jobId, status: "changed" });
    const reads = await withTenant({ userId: fin.userId, orgId: fin.orgId }, (tx) => tx.select().from(t.chainReads).where(and(eq(t.chainReads.orgId, fin.orgId), eq(t.chainReads.entityId, "ENT-SG-SYN"))), { read: true });
    // every target answered once; the only other reads are those a slice stopped before trying (its time ran out),
    // stored as "retried next run" and read by a later slice
    expect(reads.filter((r) => r.status === "ok")).toHaveLength(result.targets);
    expect(reads.filter((r) => r.status !== "ok").every((r) => r.status === "unavailable" && r.reason?.startsWith(CHAIN_RETRIED_NEXT_RUN))).toBe(true);
    expect(await openChainChecks(fin)).toEqual([]);
  }, 180_000);

  it("without the live chain the run happens in the request, as before", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const r = await startReconciliation(fin, "ENT-SG-SYN", key(), { chain: new RecordingChainClient(recordingOf([]), { now: "2026-11-21T00:00:00.000Z" }) });
    expect(r).toMatchObject({ status: 200, background: false });
    expect(r.body).toHaveProperty("runId");
  }, 60_000);
});

