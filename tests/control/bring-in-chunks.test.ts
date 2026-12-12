/**
 * B-14 against PostgreSQL 16: "Bring into reconciliation" for a large file.
 *   - the rows are inserted in chunks of at most 1,000 per INSERT statement, all in one transaction, and the upload page's
 *     request streams its progress (one line per chunk) and then the answer;
 *   - a self-serve workspace's payment-row limit (checked by the database once per statement, so per chunk) refuses the
 *     whole bring-in with the plain message and the configured limit written with a thousands separator, whether the
 *     refusal comes on the first chunk or a later one; nothing is written (the chunks already inserted are rolled back);
 *   - only a platform operator raises the limit for one organisation (audited); after that the same file comes in;
 *   - a settlement batch's rows each record the batch and their own line (not every line of the batch), so a large
 *     settlement file no longer writes rows × lines bookkeeping rows.
 * Fictional organisations, people and amounts only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeJobs, closeOwner, ownerDb, PASSWORD, resetBlank, signInWithMfa } from "./harness";
import { addTestBankAccount, useTestStorage } from "./upload-harness";
import * as sc from "./upload-scenarios";
import * as t from "../../src/server/db/schema";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { createOrganization, createUser, grantMembership } from "../../src/server/admin";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { resolveTenant, type Principal, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { setSelfServeLimits } from "../../src/server/self-serve/platform";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant/config";
import type { Mapping } from "../../src/lib/clearline/mapping";
import { POST as normalisePOST } from "../../src/app/api/control/merchant/uploads/[id]/normalise/route";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const SLUG = "ss-bulk";

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const num = async (q: ReturnType<typeof sql>) => Number((await rows(q))[0].n);
let n = 0;
const key = () => `b14-key-${++n}-${Date.now()}`;

let orgId = "", ownerId = "";
let fin: TenantContext, admin: TenantContext;
let operator: Principal, outsider: Principal;
let finCookie = "";

async function confirmed(name: string, csv: string, mapping: Mapping): Promise<string> {
  const up = await createUpload(fin, { entityId: sc.SG.entityId, fileType: mapping.fileType, fileName: name, bytes: new TextEncoder().encode(csv) }, key());
  await setUploadMapping(fin, up.upload.id, { mapping }, key());
  const v = (await validateUpload(fin, up.upload.id, key())).body;
  expect(v.counts.rejected, name).toBe(0);
  await decideUpload(fin, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  return up.upload.id;
}
const ordersCsv = (prefix: string, count: number) =>
  ["Invoice,Total,Currency,Issued", ...Array.from({ length: count }, (_, i) => `${prefix}-${i + 1},${(i % 900) + 10}.00,SGD,2026-11-01T00:00:00Z`)].join("\n") + "\n";

/** The upload page's request: streamed. Returns the progress lines and the final answer. */
async function bringIn(uploadId: string, accept = "application/x-ndjson") {
  const res = await normalisePOST(new Request(`${ORIGIN}/api/control/merchant/uploads/${uploadId}/normalise`, {
    method: "POST", body: "{}", headers: { origin: ORIGIN, cookie: `${finCookie}; clearline_org=${SLUG}`, "idempotency-key": key(), "content-type": "application/json", accept },
  }), { params: Promise.resolve({ id: uploadId }) });
  return { res, lines: (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { progress?: Record<string, unknown>; done?: { status: number; body: Record<string, unknown> } }) };
}
const writes = (lines: { progress?: Record<string, unknown> }[]) => lines.map((l) => l.progress).filter((p) => p?.stage === "writing");

beforeAll(async () => {
  useTestStorage(true);
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  await resetBlank();
  const db = ownerDb();
  orgId = await createOrganization(db, { slug: SLUG, name: "Self-serve bulk (fictional)", seed: "empty", dataMode: "live" });
  const p = defaultPolicyFor("SGD");
  await db.insert(t.merchantEntities).values({ orgId, id: sc.SG.entityId, name: "Singapore entity (fictional)", functionalCurrency: "SGD", ledger: "xero", timezone: "Asia/Singapore", utcOffsetMinutes: 480 });
  await db.insert(t.merchantPolicy).values({ orgId, entityId: sc.SG.entityId, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
    writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
  await addTestBankAccount(db, orgId, sc.SG.entityId, "SGD");
  ownerId = await createUser(db, { email: `owner@${SLUG}.example`, name: "Owner (fictional)", password: PASSWORD });
  await grantMembership(db, { orgSlug: SLUG, email: `owner@${SLUG}.example`, role: "admin" });
  await db.execute(sql`insert into self_serve_orgs (org_id, owner_user_id, country, base_currency, last_active_at) values (${orgId}, ${ownerId}, 'SG', 'SGD', now())`);
  admin = await resolveTenant({ userId: ownerId, name: "Owner", email: `owner@${SLUG}.example` }, SLUG);
  const finId = await createUser(db, { email: `finance@${SLUG}.example`, name: "Finance (fictional)", password: PASSWORD });
  await grantMembership(db, { orgSlug: SLUG, email: `finance@${SLUG}.example`, role: "finance" });
  fin = await resolveTenant({ userId: finId, name: "Finance", email: `finance@${SLUG}.example` }, SLUG);
  finCookie = await signInWithMfa(`finance@${SLUG}.example`);
  const op = await createUser(db, { email: "operator@platform-b14.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-b14.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-b14.example" };
  const out = await createUser(db, { email: "outsider@platform-b14.example", name: "Outsider (fictional)", password: PASSWORD });
  outsider = { userId: out, name: "Outsider (fictional)", email: "outsider@platform-b14.example" };
  // 18,500 payment rows already in the workspace (default limit 20,000): a 2,500-row file would take it to 21,000
  await db.execute(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at)
    select ${orgId}, 'EARLIER-' || g, ${sc.SG.entityId}, 100, 'SGD', 'open', now() from generate_series(1, 18500) g`);
}, 180_000);
afterAll(async () => {
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

let big = "";
describe("B-14: a large bring-in", () => {
  it("(a) over the workspace's limit: refused with the plain message (\"20,000\"), streamed and plain; nothing written", async () => {
    big = await confirmed("orders-2500.csv", ordersCsv("BIG", 2500), sc.SG_ORDERS_MAPPING);
    const { res, lines } = await bringIn(big);
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "application/x-ndjson; charset=utf-8"]);
    // the first chunk (1,000 rows: 19,500 in all) went in; the second (20,500) was refused by the database
    expect(writes(lines)).toEqual([{ stage: "writing", table: "invoices", rows: 1000, written: 1000, total: 2500, chunk: 1, chunks: 3 }]);
    const done = lines.at(-1)!.done!;
    expect(done.status).toBe(409);
    expect(done.body).toEqual({ error: { code: "WORKSPACE_LIMIT_REACHED", message: expect.stringMatching(
      /^This workspace's limit is 20,000 payment rows and bringing these rows in would go past it, so nothing was imported\. Contact us to raise it: /) } });
    // the same refusal without streaming (an API client)
    const plain = await bringIn(big, "application/json");
    expect([plain.res.status, plain.lines]).toEqual([409, [done.body]]);
    // all or nothing: the chunk that was inserted was rolled back with the rest
    expect(await num(sql`select count(*) as n from invoices where org_id = ${orgId} and order_id like 'BIG-%'`)).toBe(0);
    expect(await num(sql`select count(*) as n from invoices where org_id = ${orgId}`)).toBe(18500);
    expect(await rows(sql`select status from uploads where id = ${big}`)).toEqual([{ status: "confirmed" }]);
    expect(await num(sql`select count(*) as n from upload_row_targets where upload_id = ${big}`)).toBe(0);
  });

  it("(b) only a platform operator raises one organisation's limit (audited); then the same bring-in comes in, (c) in 3 chunks of at most 1,000 rows", async () => {
    const limits = { orgId, uploadMb: 50, paymentRows: 25_000, members: 5 };
    await expect(setSelfServeLimits(outsider, limits)).rejects.toThrow(/not found/i);
    await expect(setSelfServeLimits({ userId: admin.userId, name: "Owner", email: `owner@${SLUG}.example` }, limits)).rejects.toThrow(/not found/i);
    expect(await num(sql`select max_payment_rows as n from self_serve_orgs where org_id = ${orgId}`)).toBe(20_000);
    expect(await setSelfServeLimits(operator, limits)).toEqual({ orgId, status: "limits_set" });
    expect(await rows(sql`select actor_user_id, details->>'maxPaymentRows' as rows, details->'previous'->>'maxPaymentRows' as was from audit_events
      where org_id = ${orgId} and action = 'self_serve_limits_changed'`)).toEqual([{ actor_user_id: operator.userId, rows: "25000", was: "20000" }]);

    const { lines } = await bringIn(big);
    expect(lines.map((l) => l.progress?.stage ?? "done")).toEqual(["reading", "checking", "writing", "writing", "writing", "recording", "done"]);
    expect(writes(lines)).toEqual([
      { stage: "writing", table: "invoices", rows: 1000, written: 1000, total: 2500, chunk: 1, chunks: 3 },
      { stage: "writing", table: "invoices", rows: 1000, written: 2000, total: 2500, chunk: 2, chunks: 3 },
      { stage: "writing", table: "invoices", rows: 500, written: 2500, total: 2500, chunk: 3, chunks: 3 },
    ]);
    expect(lines.at(-1)!.done).toEqual({ status: 200, body: expect.objectContaining({ uploadId: big, status: "normalised", changed: true, counts: { created: 2500, existing: 0, conflict: 0, skipped: 0 } }) });
    expect(await num(sql`select count(*) as n from invoices where org_id = ${orgId} and order_id like 'BIG-%'`)).toBe(2500);
  });

  it("a settlement batch's rows each record the batch and their own line (not rows × lines)", async () => {
    const lines = 300;
    const csv = ["Payout ID,Settlement Day,Currency,Account,Payment ID,Order,Amount,Fee",
      ...Array.from({ length: lines }, (_, i) => `B-BULK-1,2026-11-02,SGD,${sc.SG.account},P-BULK-${i + 1},BIG-${i + 1},10.00,0.10`)].join("\n") + "\n";
    const id = await confirmed("settlement-300.csv", csv, sc.SG_SETTLEMENT_MAPPING);
    expect((await normaliseUpload(fin, id, key())).body.counts).toEqual({ created: lines, existing: 0, conflict: 0, skipped: 0 });
    expect(await num(sql`select count(*) as n from settlement_batch_lines where org_id = ${orgId} and batch_id = 'B-BULK-1'`)).toBe(lines);
    expect(await rows(sql`select target_table, count(*)::int as n from upload_row_targets where upload_id = ${id} group by 1 order by target_table collate "C"`))
      .toEqual([{ target_table: "settlement_batch_lines", n: lines }, { target_table: "settlement_batches", n: lines }]);
    // each row names its own line (the one carrying its payment ID)
    expect(await num(sql`select count(*) as n from upload_row_targets r join settlement_batch_lines l on l.org_id = r.org_id and r.target_key = l.batch_id || '|' || l.line_no
      join upload_rows u on u.org_id = r.org_id and u.upload_id = r.upload_id and u.row_number = r.row_number
      where r.upload_id = ${id} and r.target_table = 'settlement_batch_lines' and l.source_row = u.row_number`)).toBe(lines);
  });
});
