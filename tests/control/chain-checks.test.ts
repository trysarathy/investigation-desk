/**
 * feat/chain-live: chain-check jobs against PostgreSQL 16. "Run reconciliation" with live chain reads queues one job per
 * payment and answers without reading the chain; the worker does the jobs in short passes (batching, a deadline,
 * retries with a growing wait, a plain-English error), then re-runs the matching so the payments' verdicts move from
 * "checking" to matched or exception. The chain is a recorded client (never the network). Every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import {
  cronAuthorised, entityChainProgress, paymentChainCheck, plainChainError, processChainChecks, recheckPayment, retryDelayMs, runDueChainChecks,
} from "../../src/server/chain-checks";
import { RecordingChainClient, recordingOf, type VerifyChainClient } from "../../src/lib/clearline/merchant/chain";
import type { ChainTransfer } from "../../src/lib/clearline/merchant/types";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `cc-key-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");

async function pipeline(c: TenantContext, entityId: string, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
const chainOf = (conf: number): ChainTransfer[] => {
  const seen = sc.observedTransfers(sc.SG);
  const o4 = sc.SG.orders[3];
  return [...seen, { ...seen[0], txHash: sc.hash(o4.payment!.txIndex), to: o4.address, amountBaseUnits: 500_000_000n, block: 70_100, timestamp: o4.payment!.paidAt, confirmations: conf }];
};
const recorded = (conf = 50) => new RecordingChainClient(recordingOf(chainOf(conf)), { now: NOW.toISOString() });
/** A chain whose every read fails at once with an HTTP 503 (a provider outage). */
const down: VerifyChainClient = {
  mode: "live",
  incoming: async () => ({ status: "unavailable", reason: "ethereum-rpc eth_getLogs at rpc.example: HTTP 503 after 5 attempts", evidence: [] }),
  transfer: async () => ({ status: "unavailable", reason: "ethereum-rpc eth_getTransactionReceipt at rpc.example: HTTP 503 after 5 attempts", evidence: [] }),
};
/** A chain that never answers. */
const hangs: VerifyChainClient = { mode: "live", incoming: () => new Promise(() => undefined), transfer: () => new Promise(() => undefined) };

const jobs = () => ownerDb().select().from(t.chainCheckJobs).where(eq(t.chainCheckJobs.orgId, s.orgs.a)).orderBy(t.chainCheckJobs.orderId, t.chainCheckJobs.createdAt);
const decisions = async () => Object.fromEntries((await ownerDb().select().from(t.matchRecords).where(eq(t.matchRecords.orgId, s.orgs.a))).map((m) => [m.orderId, `${m.decision} ${m.ruleId}`]));

let ops: TenantContext, fin: TenantContext, finB: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  [ops, fin, finB] = await Promise.all([liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "finance@live-b.example", "b")]);
  await pipeline(fin, sc.SG.entityId, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, sc.SG.entityId, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("job creation", () => {
  it("Run reconciliation queues one chain check per payment, reads no chain, and answers with what it queued", async () => {
    const t0 = Date.now();
    const r = await runReconciliation(ops, sc.SG.entityId, key(), { chainChecks: "queue" });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(r.body.chainChecks).toMatchObject({ queued: 4, alreadyOpen: 0 });
    const rows = await jobs();
    expect(rows.map((j) => [j.orderId, j.status, j.attempts, j.requestedBy])).toEqual(["SG-1001", "SG-1002", "SG-1003", "SG-1004"].map((o) => [o, "queued", 0, ops.userId]));
    expect(new Set(rows.map((j) => j.batchId)).size).toBe(1);
    // nothing was read: every payment waits on its chain check, never matched
    expect(await ownerDb().select().from(t.chainReads).where(eq(t.chainReads.orgId, s.orgs.a))).toEqual([]);
    expect(Object.values(await decisions())).toEqual(Array(4).fill("exception M1.chain.unavailable"));
    expect(await entityChainProgress(ops, sc.SG.entityId)).toMatchObject({ checked: 0, total: 4, inProgress: true, failed: 0 });
    expect((await paymentChainCheck(ops, "SG-1001"))?.status).toBe("queued");
  });

  it("a second run while checks are open queues nothing again", async () => {
    const r = await runReconciliation(ops, sc.SG.entityId, key(), { chainChecks: "queue" });
    expect(r.body.chainChecks).toMatchObject({ queued: 0, alreadyOpen: 4 });
    expect(await jobs()).toHaveLength(4);
  });

  it("another organisation's member sees none of the jobs (row-level security)", async () => {
    const seen = await withTenant({ userId: finB.userId, orgId: finB.orgId }, (tx) => tx.select().from(t.chainCheckJobs), { read: true });
    expect(seen).toEqual([]);
  });
});

describe("worker", () => {
  it("does the jobs in batches; when the last one is done it re-runs the matching and the payments leave 'checking'", async () => {
    const first = await processChainChecks(ops, { entityId: sc.SG.entityId, client: recorded(), maxJobs: 2 });
    expect(first).toMatchObject({ processed: 2, done: 2, retried: 0, failed: 0, reconciled: [] }); // two still open: no re-run yet
    expect(await entityChainProgress(ops, sc.SG.entityId)).toMatchObject({ checked: 2, total: 4, inProgress: true });
    expect(Object.values(await decisions())).toEqual(Array(4).fill("exception M1.chain.unavailable"));

    const second = await processChainChecks(ops, { entityId: sc.SG.entityId, client: recorded() });
    expect(second).toMatchObject({ processed: 2, done: 2, reconciled: [sc.SG.entityId] });
    expect((await jobs()).map((j) => [j.status, j.reconciledAt !== null])).toEqual(Array(4).fill(["done", true]));
    expect(await entityChainProgress(ops, sc.SG.entityId)).toMatchObject({ checked: 4, total: 4, inProgress: false, awaitingMatch: false });
    // the verdicts moved from "chain unavailable" to what the chain shows
    expect(await decisions()).toEqual({
      "SG-1001": "exception M3.batch.unknown_batch",
      "SG-1002": "exception M3.batch.unknown_batch",
      "SG-1003": "exception M4.tolerance.underpayment_beyond_band",
      "SG-1004": "suggested_for_review M5.grouping.proposed_needs_confirmation",
    });
    const c = await paymentChainCheck(ops, "SG-1001");
    expect(c?.status).toBe("done");
    expect(c?.result?.findings).toEqual([{ finding: "ok", words: "Final transfer of an allowed token", network: "TRON", amount: expect.stringMatching(/^\d+(\.\d+)?$/), symbol: "USDT" }]);
  });

  it("an idle pass changes nothing", async () => {
    expect(await processChainChecks(ops, { entityId: sc.SG.entityId, client: recorded() })).toMatchObject({ processed: 0, reconciled: [] });
  });
});

describe("timeout and retry", () => {
  it("a read that fails is retried with a growing wait, then the job fails with a plain-English error", async () => {
    const q = await recheckPayment(ops, "SG-1003");
    expect(q).toMatchObject({ status: 202, body: { orderId: "SG-1003", queued: true } });
    let at = Date.now();
    const clock = () => at;
    const pass = () => processChainChecks(ops, { entityId: sc.SG.entityId, client: down, clock, deadline: at + 9_000, reconcile: false });
    expect(await pass()).toMatchObject({ processed: 1, retried: 1 });
    let [j] = (await jobs()).filter((x) => x.orderId === "SG-1003" && x.status !== "done");
    expect([j.status, j.attempts]).toEqual(["queued", 1]);
    expect(j.runAfter.getTime() - at).toBe(retryDelayMs(1));
    expect(j.lastError).toBe("The Ethereum data provider returned an error. Trying again automatically (attempt 2 of 4).");
    expect(j.lastError).not.toMatch(/rpc\.example|http|503/i); // never a host, URL or code
    // not due yet: nothing is taken
    expect(await pass()).toMatchObject({ processed: 0 });
    for (const attempt of [2, 3, 4]) {
      at += retryDelayMs(attempt - 1);
      expect(await pass()).toMatchObject({ processed: 1 });
    }
    [j] = (await jobs()).filter((x) => x.orderId === "SG-1003" && x.status !== "done");
    expect([j.status, j.attempts]).toEqual(["failed", 4]);
    expect(j.lastError).toBe('The Ethereum data provider returned an error. Tried 4 times; use "Re-check chain" to try again.');
    expect(await entityChainProgress(ops, sc.SG.entityId)).toMatchObject({ failed: 1, inProgress: false, awaitingMatch: true });
    // the re-run of matching marks it; the failed payment stays "chain unavailable", never matched
    expect((await processChainChecks(ops, { entityId: sc.SG.entityId, client: down })).reconciled).toEqual([sc.SG.entityId]);
  });

  it("a chain that never answers is cut off at the pass's deadline: the pass ends in time and the attempt is not used up", async () => {
    await recheckPayment(ops, "SG-1002");
    const t0 = Date.now();
    const r = await processChainChecks(ops, { entityId: sc.SG.entityId, client: hangs, deadline: t0 + 3_000, reconcile: false });
    expect(Date.now() - t0).toBeLessThan(3_500);
    expect(r).toMatchObject({ processed: 1, retried: 1 });
    const [j] = (await jobs()).filter((x) => x.orderId === "SG-1002" && x.status === "queued");
    expect(j.attempts).toBe(0); // cut short by this pass's time, not by the chain: no attempt used
    expect(j.lastError).toMatch(/^The blockchain data provider didn't answer within 8 seconds\./);
  });

  it("each read of a full pass has at most 8 s, so a pass with a hanging chain still ends inside 10 s", async () => {
    const t0 = Date.now();
    const r = await processChainChecks(ops, { entityId: sc.SG.entityId, client: hangs, reconcile: false });
    const ms = Date.now() - t0;
    expect(ms).toBeLessThan(10_000);
    expect(ms).toBeGreaterThan(7_000); // the read had its full 8 s (less the pass's 1 s reserve), not a shortcut
    expect(r.processed).toBe(1);
  }, 20_000);
});

describe("cron", () => {
  it("runs only with the exact Bearer CRON_SECRET (16+ characters)", () => {
    const secret = "fictional-cron-secret-0001";
    expect(cronAuthorised(`Bearer ${secret}`, secret)).toBe(true);
    expect(cronAuthorised(`Bearer ${secret}x`, secret)).toBe(false);
    expect(cronAuthorised(null, secret)).toBe(false);
    expect(cronAuthorised("Bearer short", "short")).toBe(false);
    expect(cronAuthorised("Bearer ", undefined)).toBe(false);
  });

  it("acts, through the jobs login, as the member who queued the jobs, under row-level security", async () => {
    const pool = new Pool({ connectionString: process.env.CLEARLINE_TEST_JOBS_URL, max: 1 });
    try {
      // the jobs login reaches the table only through chain_checks_due
      await expect(pool.query("select * from chain_check_jobs")).rejects.toThrow(/permission denied/);
      const r = await runDueChainChecks(drizzle(pool), { client: recorded() });
      expect(r).toMatchObject({ members: 1, processed: 1, done: 1, reconciled: [sc.SG.entityId] });
      expect((await jobs()).filter((x) => x.status === "queued" || x.status === "running")).toEqual([]);
    } finally { await pool.end(); }
  });

  it("plain-English errors never echo the technical reason", () => {
    expect(plainChainError(["TRONGRID_API_KEY is not set"])).toBe("Chain checks for Tron aren't set up yet: the data provider key or URL is missing. An admin needs to add it.");
    expect(plainChainError(["trongrid at api.trongrid.io: HTTP 429 after 5 attempts"])).toBe("The Tron data provider is limiting how often we can ask.");
    expect(plainChainError(["something odd"])).toBe("The blockchain could not be read for this payment.");
  });
});

describe("unchanged without live chain reads", () => {
  it("a run without chain checks queued keeps the inline verify (recorded client passed in): no job is queued", async () => {
    const before = (await jobs()).length;
    await runReconciliation(ops, sc.SG.entityId, key(), { chain: recorded(), now: NOW });
    expect((await jobs()).length).toBe(before);
  });
});

