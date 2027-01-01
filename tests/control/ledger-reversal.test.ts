/**
 * v4 M6 (B115): taking a Xero posting back, against PostgreSQL 16 with a MOCKED Xero (no network: every Xero answer
 * below is written by this test; ids are fictional UUIDs). Covers: off unless posting is on; asked by Finance, decided
 * by a different Approver, nothing sent before; a payment deleted and a posted journal voided, each with its own
 * Idempotency-Key; a failure kept with its reason and a Retry that sends only what is left with the same key; a reversed
 * journal never posted again; the database refusing 'reversed' before every record is taken back. Fictional values only.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { liveKey, seedSgLive, sgChain, type LiveSg } from "./live-data";
import { signPostingRules } from "./posting-rules-sign";
import { listenTo, queued } from "./webhook-listen";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { chooseLedgerTenant, completeLedgerConnect, setLedgerAccountMap, startLedgerConnect } from "../../src/server/ledger-connect";
import { RequestRefused } from "../../src/server/errors";
import { postJournalToXero } from "../../src/server/ledger-posting";
import { decideLedgerReversal, requestLedgerReversal, reversalStates, runLedgerReversal } from "../../src/server/ledger-reversal";
import { journalDraftFile } from "../../src/server/exports";
import { runReconciliation, updateMerchantPolicy } from "../../src/server/merchant";
import { decideMerchantApproval, listMerchantApprovals, merchantShell } from "../../src/server/merchant-ui";
import { LEDGER_LIMITS, LedgerRateLimiter } from "../../src/lib/accounting/connect/rate-limit";
import { startXeroStandin, type Standin } from "../../scripts/ledger/standin-server";

type Init = { method: string; headers: Record<string, string>; body?: string };
type Res = { ok: boolean; status: number; headers: { get(n: string): string | null }; json(): Promise<unknown>; text(): Promise<string> };
const res = (status: number, body: unknown): Res => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });

/** A mocked Xero organisation that creates, deletes and voids records. */
class MockXero {
  org = { BaseCurrency: "SGD", Timezone: "SINGAPORESTANDARDTIME", IsDemoCompany: true, PeriodLockDate: null, EndOfYearLockDate: null };
  invoices = new Map<string, { InvoiceID: string; AmountDue: number; Status: string; CurrencyCode: string }>();
  payments = new Map<string, string>();
  journals = new Map<string, { Status: string; Narration: string; JournalLines: unknown[] }>();
  calls: { method: string; path: string; key?: string; body?: unknown }[] = [];
  created = new Map<string, string>();
  failNext = new Set<string>();
  fetch = async (url: string, init: Init): Promise<Res> => {
    const u = new URL(url);
    if (u.pathname.endsWith("/connect/token")) return res(200, { access_token: "access-r", refresh_token: "refresh-r", expires_in: 1800, token_type: "Bearer" });
    const path = u.pathname.replace(/^.*\/api\.xro\/2\.0/, "");
    const key = init.headers["Idempotency-Key"];
    const body = init.body ? JSON.parse(init.body) : undefined;
    this.calls.push({ method: init.method, path, key, body });
    const verb = `${init.method} ${path.replace(/[0-9a-f-]{36}$/, ":id")}`;
    if (this.failNext.delete(verb)) return res(500, { Message: "fictional outage" });
    if (init.method === "GET" && path === "/Organisation") return res(200, { Organisations: [this.org] });
    if (init.method === "GET" && path === "/Invoices") {
      const nums = (u.searchParams.get("InvoiceNumbers") ?? "").split(",");
      return res(200, { Invoices: nums.filter((x) => this.invoices.has(x)).map((x) => ({ InvoiceNumber: x, Type: "ACCREC", ...this.invoices.get(x)! })) });
    }
    if (init.method === "PUT" && (path === "/Payments" || path === "/ManualJournals")) {
      const id = this.created.get(key!) ?? randomUUID();
      this.created.set(key!, id);
      if (path === "/Payments") { this.payments.set(id, "AUTHORISED"); return res(200, { Payments: [{ PaymentID: id }] }); }
      const m = body.ManualJournals[0];
      if (!this.journals.has(id)) this.journals.set(id, { Status: m.Status, Narration: m.Narration, JournalLines: m.JournalLines });
      return res(200, { ManualJournals: [{ ManualJournalID: id, Status: m.Status }] });
    }
    const pay = /^\/Payments\/([0-9a-f-]{36})$/.exec(path);
    if (init.method === "POST" && pay && this.payments.has(pay[1])) { this.payments.set(pay[1], body.Status); return res(200, { Payments: [{ PaymentID: pay[1], Status: body.Status }] }); }
    const mj = /^\/ManualJournals\/([0-9a-f-]{36})$/.exec(path);
    if (mj && this.journals.has(mj[1])) {
      const j = this.journals.get(mj[1])!;
      if (init.method === "POST") j.Status = body.ManualJournals[0].Status;
      return res(200, { ManualJournals: [{ ManualJournalID: mj[1], ...j }] });
    }
    return res(404, {});
  };
  sent = (method: string) => this.calls.filter((c) => c.method === method && c.path !== "/Organisation");
}

let s: LiveSeed;
let live: LiveSg;
let standin: Standin;
let connId: string;
let xero: MockXero;
let approved: string[] = [];
const saved: Record<string, string | undefined> = {};
const KEYS = ["CLEARLINE_LEDGER_ENV", "XERO_CLIENT_ID", "XERO_CLIENT_SECRET", "CLEARLINE_XERO_STANDIN_URL", "CLEARLINE_LEDGER_TOKEN_KEY", "CLEARLINE_ORIGIN"];
const deps = () => ({ xeroPosting: true, fetchFn: xero.fetch, limiter: new LedgerRateLimiter(LEDGER_LIMITS, () => Date.now()), sleep: async () => {} });
const key = () => `rv-${randomUUID()}`;

async function connectXero(ctx: TenantContext): Promise<string> {
  const st = await startLedgerConnect(ctx, { provider: "xero" });
  const r = await fetch(st.authorizeUrl, { redirect: "manual" });
  const q = Object.fromEntries(new URL(r.headers.get("location")!).searchParams);
  const done = await completeLedgerConnect(q as { state: string }, st.browserBinding);
  if (done.status === "choose_tenant") await chooseLedgerTenant(ctx, { connectionId: done.connectionId, tenantId: standin.orgs[0].tenantId });
  return done.connectionId;
}
async function refusedWith(p: Promise<unknown>, code: string) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e, `expected a refusal ${code}`).toBeInstanceOf(RequestRefused);
  expect((e as RequestRefused).code).toBe(code);
}
/** Test only: the table owner removes a journal's posting rows (the app never can), so each test starts from "never posted". */
async function neverSent(id: string) {
  await ownerDb().transaction(async (tx) => {
    await tx.execute(sql.raw("alter table ledger_postings disable trigger user"));
    await tx.execute(sql`delete from ledger_postings where org_id = ${live.fin.orgId} and proposal_id = ${id}`);
    await tx.execute(sql.raw("alter table ledger_postings enable trigger user"));
  });
}
const confirmation = async () => {
  for (const id of approved.filter((x) => x.startsWith("JP-CONF-"))) {
    const [p] = await ownerDb().select().from(t.merchantJournalProposals).where(eq(t.merchantJournalProposals.id, id));
    if ((p.lines as { account: string }[]).some((l) => l.account === "accounts_receivable")) { await neverSent(id); return id; }
  }
  throw new Error("no approved confirmation journal in the fixture");
};
const settlement = async () => { const id = approved.find((x) => x.startsWith("JP-SETL-"))!; await neverSent(id); return id; };
const post = async (id: string) => { const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps()); expect(r.status).toBe("posted"); return r; };

beforeAll(async () => {
  useTestStorage();
  for (const k of KEYS) saved[k] = process.env[k];
  standin = await startXeroStandin({ port: 4181, clientId: "standin-xero-client" });
  Object.assign(process.env, { CLEARLINE_LEDGER_ENV: "standin", XERO_CLIENT_ID: "standin-xero-client", CLEARLINE_XERO_STANDIN_URL: standin.url,
    CLEARLINE_LEDGER_TOKEN_KEY: randomBytes(32).toString("base64"), CLEARLINE_ORIGIN: process.env.CLEARLINE_ORIGIN ?? "http://127.0.0.1:4160" });
  delete process.env.XERO_CLIENT_SECRET;
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-rv");
  live = await seedSgLive(s, "ZQX-REV-MARKER");
  await updateMerchantPolicy(live.admin, live.entityId, { allowImportedBankLinesAsVerified: true }, 1, liveKey());
  await runReconciliation(live.ops, live.entityId, liveKey(), { chain: sgChain() });
  const month = (await merchantShell(live.ops)).entities.find((e) => e.id === live.entityId)!.months[0];
  connId = await connectXero(live.admin);
  await signPostingRules(live.admin.orgId, live.admin.userId);
  await setLedgerAccountMap(live.fin, { connectionId: connId, accounts: { provider_clearing: "090", customer_overpayments: "835", payment_shortfall_expense: "463", payment_processing_fees: "404", bank: "091", sales_refunds: "410", requote_rate_difference: "498" } });
  const f = await journalDraftFile(live.fin, live.entityId, month, "xero");
  approved = [...new Set(f.body.trim().split("\r\n").slice(1).map((l) => l.split(" | ")[1]))];
});
afterAll(async () => {
  await standin?.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await closeDatabase(); await closeOwner();
});
beforeEach(async () => {
  xero = new MockXero();
  for (const inv of await ownerDb().select().from(t.invoices).where(and(eq(t.invoices.orgId, live.fin.orgId), eq(t.invoices.entityId, live.entityId)))) {
    xero.invoices.set(inv.orderId, { InvoiceID: randomUUID(), AmountDue: 1_000_000, Status: "AUTHORISED", CurrencyCode: "SGD" });
  }
});

describe("reversing a Xero posting (v4 M6, B115)", () => {
  it("is off unless posting is on, like posting itself", async () => {
    const p = await post(await confirmation());
    await refusedWith(requestLedgerReversal(live.fin, { postingId: p.id, reason: "Wrong invoice" }, key(), { ...deps(), xeroPosting: false }), "POSTING_DISABLED");
  });

  it("Finance asks, a different Approver approves; only then is the payment deleted in Xero, and the posting is reversed for good", async () => {
    const id = await confirmation();
    await listenTo(live.fin.orgId, live.admin.userId, ["sync.completed"]); // B125: the posting and its reversal are each told once
    const p = await post(id);
    const payId = p.parts[0].externalId!;
    xero.calls = [];
    // a Viewer and an Approver cannot ask; Finance can, and nothing goes to Xero yet
    await expect(requestLedgerReversal(live.viewer, { postingId: p.id, reason: "Wrong invoice" }, key(), deps())).rejects.toMatchObject({ status: 403 });
    const req = (await requestLedgerReversal(live.fin, { postingId: p.id, reason: "Paid the wrong invoice" }, key(), deps())).body;
    expect(req.records).toEqual([{ kind: "payment", ref: p.parts[0].ref, externalId: payId }]);
    await refusedWith(runLedgerReversal(live.fin, p.id, deps()), "REVERSAL_NOT_APPROVED");
    expect(xero.sent("POST")).toHaveLength(0);
    // the person who asked never approves; the Approver must review the exact version
    await expect(decideLedgerReversal(live.fin, req.requestId, { decision: "approve", reason: "ok by me", payloadSha256: req.payloadSha256 }, key(), deps())).rejects.toMatchObject({ status: 403 });
    await refusedWith(decideLedgerReversal(live.approver, req.requestId, { decision: "approve", reason: "Checked in Xero", payloadSha256: "0".repeat(64) }, key(), deps()), "VERSION_MISMATCH");
    const d = await decideLedgerReversal(live.approver, req.requestId, { decision: "approve", reason: "Checked in Xero", payloadSha256: req.payloadSha256 }, key(), deps());
    expect(d.body).toMatchObject({ status: "approved", posting: { status: "reversed", reversalError: null } });
    expect(xero.sent("POST")).toEqual([expect.objectContaining({ path: `/Payments/${payId}`, key: expect.stringMatching(/^cl-xp-[0-9a-f]{40}-p0-rv$/), body: { Status: "DELETED" } })]);
    expect(xero.payments.get(payId)).toBe("DELETED");
    expect(d.body.posting!.reversal).toEqual([expect.objectContaining({ ledgerStatus: "DELETED" })]);
    // final: never posted again, never asked again, a second run sends nothing
    await refusedWith(postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps()), "POSTING_REVERSED");
    await refusedWith(requestLedgerReversal(live.fin, { postingId: p.id, reason: "again" }, key(), deps()), "NOT_POSTED");
    xero.calls = [];
    expect((await runLedgerReversal(live.approver, p.id, deps())).status).toBe("reversed");
    expect(xero.sent("POST")).toHaveLength(0);
    expect((await queued(live.fin.orgId, "sync.completed")).filter((x) => x.record === p.id)).toEqual([{ record: p.id, entity: live.entityId, status: "posted" }, { record: p.id, entity: live.entityId, status: "reversed" }]);
    const audit = await ownerDb().select({ a: t.auditEvents.action }).from(t.auditEvents).where(and(eq(t.auditEvents.orgId, live.fin.orgId), eq(t.auditEvents.entityId, id)));
    expect(audit.map((x) => x.a)).toEqual(expect.arrayContaining(["ledger_reversal_requested", "ledger_reversal_approved", "ledger_posting_reversed"]));
  });

  it("a rejected request sends nothing and the posting stays posted", async () => {
    const p = await post(await confirmation());
    xero.calls = [];
    const req = (await requestLedgerReversal(live.fin, { postingId: p.id, reason: "Not sure" }, key(), deps())).body;
    // it waits on the Approvals screen, and that screen's one decision endpoint decides it
    expect((await listMerchantApprovals(live.approver)).requests.find((r) => r.id === req.requestId)).toMatchObject({ kind: "ledger_reversal", status: "pending", payload: { proposalId: p.proposalId } });
    // B376: the Ledger page asks for the listed postings' own requests, however many other reversals there are
    expect((await reversalStates(live.fin, [p.id])).get(p.id)).toBe("pending");
    expect((await reversalStates(live.fin, ["00000000-0000-4000-8000-000000000000"])).size).toBe(0);
    expect((await reversalStates(live.fin, [])).size).toBe(0);
    const d = await decideMerchantApproval(live.approver, req.requestId, { decision: "reject", reason: "It is right", payloadSha256: req.payloadSha256 }, key());
    expect(d.body).toMatchObject({ status: "rejected" });
    expect(xero.sent("POST")).toHaveLength(0);
    const [row] = await ownerDb().select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, live.fin.orgId), eq(t.ledgerPostings.id, p.id)));
    expect(row.status).toBe("posted");
    expect((await reversalStates(live.fin, [p.id])).has(p.id)).toBe(false); // rejected: "Reverse in Xero" is offered again
  });

  it("a journal a person posted in Xero is voided; an outage is kept with its reason and Retry sends it once more with the same key", async () => {
    const p = await post(await settlement());
    const mjId = p.parts[0].externalId!;
    xero.journals.get(mjId)!.Status = "POSTED"; // a person posted the draft in Xero
    const req = (await requestLedgerReversal(live.fin, { postingId: p.id, reason: "Settlement booked twice" }, key(), deps())).body;
    xero.calls = [];
    xero.failNext.add("POST /ManualJournals/:id");
    const d = await decideLedgerReversal(live.approver, req.requestId, { decision: "approve", reason: "Agreed", payloadSha256: req.payloadSha256 }, key(), deps());
    expect(d.body.posting).toMatchObject({ status: "posted", reversal: [], reversalError: { code: "XERO_REFUSED", message: expect.stringContaining("Retry reversal") } });
    const first = xero.sent("POST")[0];
    expect(first.body).toMatchObject({ ManualJournals: [{ ManualJournalID: mjId, Status: "VOIDED" }] });
    const r = await runLedgerReversal(live.fin, p.id, deps());
    expect(r).toMatchObject({ status: "reversed", reversal: [expect.objectContaining({ ledgerStatus: "VOIDED" })] });
    expect(xero.sent("POST").map((c) => c.key)).toEqual([first.key, first.key]);
    expect(xero.journals.get(mjId)!.Status).toBe("VOIDED");
  });

  it("the database keeps a posting posted until every record is taken back, and a reversed one never changes", async () => {
    const p = await post(await confirmation());
    const where = sql`org_id = ${live.fin.orgId} and id = ${p.id}`;
    const err = (q: Promise<unknown>) => q.then(() => "", (e: { cause?: Error; message: string }) => e.cause?.message ?? e.message);
    expect(await err(ownerDb().execute(sql`update ledger_postings set status = 'reversed', reversed_at = now() where ${where}`))).toMatch(/every record of it is taken back/);
    expect(await err(ownerDb().execute(sql`update ledger_postings set attempts = attempts + 1 where ${where}`))).toMatch(/can only be reversed/);
    const [row] = await ownerDb().select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, live.fin.orgId), eq(t.ledgerPostings.id, p.id)));
    const entry = JSON.stringify(row.parts.map((x) => ({ idempotencyKey: x.idempotencyKey, ledgerStatus: "DELETED", at: "2026-12-01T00:00:00.000Z" })));
    await ownerDb().execute(sql`update ledger_postings set reversal = ${entry}::jsonb, status = 'reversed', reversed_at = now() where ${where}`);
    expect(await err(ownerDb().execute(sql`update ledger_postings set reversal = '[]'::jsonb where ${where}`))).toMatch(/final/);
  });
});
