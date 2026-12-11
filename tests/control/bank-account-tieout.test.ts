/**
 * B-04 against PostgreSQL 16 (customer test, 9 Dec 2026): a bank statement prints the account its own way ("****0002")
 * and the settlement report names it in full ("US00FICT0000000002"). The batch ties because the statement was uploaded
 * under the configured bank account ending 0002 (the upload's bank_account_id), not because the texts agree. A statement
 * uploaded under another configured account never ties it. Fictional values only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOwner, ownerDb, resetBlank } from "./harness";
import { addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { batchBridge } from "../../src/server/merchant";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let fin: TenantContext, approver: TenantContext;
let n = 0;
const key = () => `b04-key-${++n}-${Date.now()}`;

async function bringIn(bankAccountId: string | undefined, fileType: "bank_statement" | "settlement_report", fileName: string, bytes: Uint8Array, mapping?: Mapping) {
  const up = await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType, fileName, bytes, ...(bankAccountId ? { bankAccountId } : {}) }, key());
  if (mapping) await setUploadMapping(fin, up.upload.id, { mapping }, key());
  const v = (await validateUpload(fin, up.upload.id, key())).body;
  const bank = fileType === "bank_statement";
  await decideUpload(bank ? approver : fin, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  return (await normaliseUpload(bank ? approver : fin, up.upload.id, key())).body;
}
/** The US scenario's MT940 with the account printed as the bank's portal prints it: masked, last four only. */
const maskedMt940 = (statement: string) => new TextEncoder().encode(new TextDecoder().decode(sc.usMt940()).replace(`:25:${sc.US.account}`, ":25:****0002").replace(":20:STMT-US-1113", `:20:${statement}`));

beforeAll(async () => {
  useTestStorage();
  await resetBlank();
  s = await seedLiveMerchants(ownerDb());
  fin = await liveCtx(s, "finance@live-a.example", "a");
  approver = await liveCtx(s, "approver@live-a.example", "a");
}, 120_000);
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("B-04: the batch ties to the statement of its configured bank account, whatever account text the statement prints", () => {
  const bridge = () => batchBridge(fin, sc.US.batch.id);
  it("a statement uploaded under another configured account (ending 0009) is not the batch's bank line", async () => {
    const other = await addTestBankAccount(ownerDb(), s.orgs.a, "ENT-LIVE-SG", "USD", "Another USD account (fictional)", "0009");
    expect((await bringIn(undefined, "settlement_report", "us-settlement.csv", sc.usSettlementCsv(), sc.US_SETTLEMENT_MAPPING)).counts).toMatchObject({ created: 2, skipped: 0 });
    expect((await bringIn(other, "bank_statement", "other.sta", maskedMt940("STMT-OTHER-1113"))).counts).toMatchObject({ created: 1 });
    const b = await bridge();
    expect([b.checks.netEqualsBankLine, b.bankLineId]).toEqual([false, null]);
  });
  it("the same statement uploaded under the configured account ending 0002 is the batch's bank line, and says why", async () => {
    const usd = await addTestBankAccount(ownerDb(), s.orgs.a, "ENT-LIVE-SG", "USD", "ENT-LIVE-SG USD account (fictional)", "0002");
    expect((await bringIn(usd, "bank_statement", "usd.sta", maskedMt940("STMT-US-1113"))).counts).toMatchObject({ created: 1 });
    const b = await bridge();
    // the bank-line check passes on the configured account (no provider export is loaded here, so the batch's payments
    // are unknown and it is not tied on its other checks; the engine test ties a whole batch this way)
    expect(b.checks.netEqualsBankLine).toBe(true);
    expect(b.bankLineId).toMatch(/^FILE-/);
    expect(b.bankAccountNote).toBe(`Settlement report account "${sc.US.account}" ends in 0002, the configured bank account this statement was uploaded under; the statement printed it as "****0002".`);
  });
});
