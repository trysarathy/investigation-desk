/**
 * feat/xero-part2: "Post to Xero" against PostgreSQL 16 with a MOCKED Xero (no network: every Xero answer below is
 * written by this test). A live merchant filled through the real upload pipeline; Xero connected through the local
 * stand-in (fictional organisation), then every posting call goes to the mock. Covers: success, a duplicate prevented
 * (twice in a row, and a lost answer retried with the same Idempotency-Key), token refresh, a 429 waited out, the lock
 * date and timezone refusals, a currency refusal, a split payment, the posting log and its plain-English errors, and
 * that a posted journal never also reaches the export file. Fictional values only.
 */
import { randomBytes } from "node:crypto";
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
import { chooseLedgerTenant, completeLedgerConnect, draftJournalToLedger, sendOnce, setLedgerAccountMap, startLedgerConnect } from "../../src/server/ledger-connect";
import { RequestRefused } from "../../src/server/errors";
import { countLedgerPostings, ledgerPostingsFor, listLedgerPostings, postJournalToXero, xeroChartOfAccounts, xeroPostingEnabled } from "../../src/server/ledger-posting";
import { journalDraftFile, ledgerPostingsCsv } from "../../src/server/exports";
import { GET as exportPostings } from "../../src/app/api/control/merchant/exports/ledger-postings/route";
import { POSTINGS_CSV_HEADER } from "../../src/lib/clearline/merchant/ledger-postings-view";
import { runReconciliation, updateMerchantPolicy } from "../../src/server/merchant";
import { decideAllocation, saveAllocationDraft, submitAllocations } from "../../src/server/allocations";
import { merchantShell } from "../../src/server/merchant-ui";
import { LEDGER_LIMITS, LedgerRateLimiter } from "../../src/lib/accounting/connect/rate-limit";
import { startXeroStandin, type Standin } from "../../scripts/ledger/standin-server";

type Init = { method: string; headers: Record<string, string>; body?: string };
type Res = { ok: boolean; status: number; headers: { get(n: string): string | null }; json(): Promise<unknown>; text(): Promise<string> };
const res = (status: number, body: unknown, headers: Record<string, string> = {}): Res => ({
  ok: status >= 200 && status < 300, status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body),
});

/** A mocked Xero organisation: what it answers is set by each test; every call is recorded. */
class MockXero {
  org = { BaseCurrency: "SGD", Timezone: "SINGAPORESTANDARDTIME", IsDemoCompany: true, PeriodLockDate: null as string | null, EndOfYearLockDate: null as string | null };
  invoices = new Map<string, { InvoiceID: string; AmountDue: number; Status: string; CurrencyCode: string }>();
  calls: { method: string; path: string; key?: string; auth?: string; body?: unknown }[] = [];
  /** by Idempotency-Key: the record Xero created (Xero replays it for the same key) */
  created = new Map<string, string>();
  /** answers to give before the normal one, per "METHOD /Path" */
  queued = new Map<string, Res[]>();
  /** after creating the record, answer with this instead (a lost answer) */
  loseNext = new Set<string>();
  refreshes = 0;
  n = 0;
  fetch = async (url: string, init: Init): Promise<Res> => {
    const u = new URL(url);
    if (u.pathname.endsWith("/connect/token")) {
      this.refreshes++;
      return res(200, { access_token: `access-refreshed-${this.refreshes}`, refresh_token: `refresh-${this.refreshes}`, expires_in: 1800, token_type: "Bearer" });
    }
    const path = u.pathname.replace(/^.*\/api\.xro\/2\.0/, "");
    const key = init.headers["Idempotency-Key"];
    this.calls.push({ method: init.method, path, key, auth: init.headers.Authorization, body: init.body ? JSON.parse(init.body) : undefined });
    const q = this.queued.get(`${init.method} ${path}`);
    if (q?.length) return q.shift()!;
    if (init.method === "GET" && path === "/Organisation") return res(200, { Organisations: [this.org] });
    if (init.method === "GET" && path === "/Accounts") return res(200, { Accounts: [{ Code: "090", Name: "Stablecoin Clearing (fictional)", Type: "BANK", Status: "ACTIVE" }, { Code: "404", Name: "Bank fees", Type: "EXPENSE", Status: "ACTIVE" }] });
    if (init.method === "GET" && path === "/Invoices") {
      const nums = (u.searchParams.get("InvoiceNumbers") ?? "").split(",");
      return res(200, { Invoices: nums.filter((x) => this.invoices.has(x)).map((x) => ({ InvoiceNumber: x, Type: "ACCREC", ...this.invoices.get(x)! })) });
    }
    if (init.method === "PUT" && (path === "/Payments" || path === "/ManualJournals")) {
      const id = this.created.get(key!) ?? `${path === "/Payments" ? "pay" : "mj"}-${++this.n}`;
      if (!this.created.has(key!) && path === "/Payments") {
        const b = JSON.parse(init.body!).Payments[0];
        const inv = [...this.invoices.values()].find((i) => i.InvoiceID === b.Invoice.InvoiceID)!;
        inv.AmountDue = Math.round((inv.AmountDue - b.Amount) * 100) / 100;
      }
      this.created.set(key!, id);
      if (this.loseNext.delete(`${init.method} ${path}`)) return res(500, { Message: "lost" });
      return res(200, path === "/Payments" ? { Payments: [{ PaymentID: id }] } : { ManualJournals: [{ ManualJournalID: id, Status: JSON.parse(init.body!).ManualJournals[0].Status }] });
    }
    return res(404, {});
  };
  puts = () => this.calls.filter((c) => c.method === "PUT");
}

let s: LiveSeed;
let live: LiveSg;
let xeroStandin: Standin;
let connId: string;
let xero: MockXero;
let clock = Date.now();
let slept: number[] = [];
const saved: Record<string, string | undefined> = {};
const KEYS = ["CLEARLINE_LEDGER_ENV", "XERO_CLIENT_ID", "XERO_CLIENT_SECRET", "CLEARLINE_XERO_STANDIN_URL", "CLEARLINE_LEDGER_TOKEN_KEY", "CLEARLINE_ORIGIN"];
// posting is on in these tests (fix/xero-preview-only: off by default; CLEARLINE_XERO_POSTING=1 on a server)
const deps = () => ({ xeroPosting: true, fetchFn: xero.fetch, limiter: new LedgerRateLimiter(LEDGER_LIMITS, () => clock), sleep: async (ms: number) => { slept.push(ms); clock += ms; } });
const proposal = async (id: string) => (await ownerDb().select().from(t.merchantJournalProposals).where(eq(t.merchantJournalProposals.id, id)))[0];
let approved: string[] = [];

async function connectXero(ctx: TenantContext): Promise<string> {
  const st = await startLedgerConnect(ctx, { provider: "xero" });
  const r = await fetch(st.authorizeUrl, { redirect: "manual" });
  const q = Object.fromEntries(new URL(r.headers.get("location")!).searchParams);
  const done = await completeLedgerConnect(q as { state: string }, st.browserBinding);
  if (done.status === "choose_tenant") await chooseLedgerTenant(ctx, { connectionId: done.connectionId, tenantId: xeroStandin.orgs[0].tenantId });
  return done.connectionId;
}

beforeAll(async () => {
  useTestStorage();
  for (const k of KEYS) saved[k] = process.env[k];
  xeroStandin = await startXeroStandin({ port: 4179, clientId: "standin-xero-client" });
  Object.assign(process.env, { CLEARLINE_LEDGER_ENV: "standin", XERO_CLIENT_ID: "standin-xero-client", CLEARLINE_XERO_STANDIN_URL: xeroStandin.url,
    CLEARLINE_LEDGER_TOKEN_KEY: randomBytes(32).toString("base64"), CLEARLINE_ORIGIN: process.env.CLEARLINE_ORIGIN ?? "http://127.0.0.1:4160" });
  delete process.env.XERO_CLIENT_SECRET;
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-xp");
  live = await seedSgLive(s, "ZQX-POST-MARKER");
  await updateMerchantPolicy(live.admin, live.entityId, { allowImportedBankLinesAsVerified: true }, 1, liveKey());
  await runReconciliation(live.ops, live.entityId, liveKey(), { chain: sgChain() });
  const month = (await merchantShell(live.ops)).entities.find((e) => e.id === live.entityId)!.months[0];
  connId = await connectXero(live.admin);
  await signPostingRules(live.admin.orgId, live.admin.userId);
  await setLedgerAccountMap(live.fin, { connectionId: connId, accounts: { provider_clearing: "090", customer_overpayments: "835", payment_shortfall_expense: "463", payment_processing_fees: "404", bank: "091", sales_refunds: "410", requote_rate_difference: "498" } });
  // the approved reconciliations: what the export file holds (docs/POSTING_RULES.md §0.6, Q1)
  const f = await journalDraftFile(live.fin, live.entityId, month, "xero");
  approved = [...new Set(f.body.trim().split("\r\n").slice(1).map((l) => l.split(" | ")[1]))];
});
afterAll(async () => {
  await xeroStandin?.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await closeDatabase(); await closeOwner();
});
beforeEach(async () => {
  xero = new MockXero();
  slept = [];
  // every invoice of the entity is open in the mocked Xero with plenty due
  for (const inv of await ownerDb().select().from(t.invoices).where(and(eq(t.invoices.orgId, live.fin.orgId), eq(t.invoices.entityId, live.entityId)))) {
    xero.invoices.set(inv.orderId, { InvoiceID: `xinv-${inv.orderId}`, AmountDue: 1_000_000, Status: "AUTHORISED", CurrencyCode: "SGD" });
  }
});

/** Test only: the table owner removes a journal's posting-log and draft-journal rows (the app never can). */
async function neverSent(id: string) {
  await ownerDb().transaction(async (tx) => {
    for (const table of ["ledger_postings", "ledger_journal_drafts"]) {
      await tx.execute(sql.raw(`alter table ${table} disable trigger user`));
      await tx.execute(sql`delete from ${sql.identifier(table)} where org_id = ${live.fin.orgId} and proposal_id = ${id}`);
      await tx.execute(sql.raw(`alter table ${table} enable trigger user`));
    }
  });
}
/** The database's own refusal (its message is on the driver error's cause). */
async function sendOnceRefused(p: Promise<unknown>) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(sendOnce(e), String((e as { cause?: Error })?.cause?.message ?? e)).toBe(true);
}
async function refusedWith(p: Promise<unknown>, code: string) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e, `expected a refusal ${code}`).toBeInstanceOf(RequestRefused);
  expect((e as RequestRefused).code).toBe(code);
}
const inFile = async (id: string) => {
  const date = ((await proposal(id)).evidenceRefs as { entryDate: string }).entryDate;
  return (await journalDraftFile(live.fin, live.entityId, date.slice(0, 7), "xero")).body.includes(` | ${id} | `);
};
/** The approved settlement journal (Bank, Fees, Clearing): no invoice, so only a manual journal. */
const settlement = () => approved.find((x) => x.startsWith("JP-SETL-"))!;

/**
 * An approved confirmation journal (one payment, receivable credited) with no posting yet. The fixture has two;
 * postings cannot be deleted by the app (a trigger refuses it), so between tests the table owner removes the earlier
 * test's rows for that journal with the user triggers off: each test starts from "never posted".
 */
async function nextConfirmation(): Promise<string> {
  for (const id of approved) {
    if (!id.startsWith("JP-CONF-")) continue;
    const p = await proposal(id);
    if (!(p.lines as { account: string }[]).some((l) => l.account === "accounts_receivable")) continue;
    await neverSent(id);
    return id;
  }
  throw new Error("no approved confirmation journal in the fixture");
}

describe("Post to Xero is off unless the operator turns it on (CLEARLINE_XERO_POSTING=1)", () => {
  it("only the exact value 1 turns it on", () => {
    expect(xeroPostingEnabled({})).toBe(false);
    for (const v of ["0", "true", "yes", "", " 1"]) expect(xeroPostingEnabled({ CLEARLINE_XERO_POSTING: v })).toBe(false);
    expect(xeroPostingEnabled({ CLEARLINE_XERO_POSTING: "1" })).toBe(true);
  });

  it("by default it refuses with POSTING_DISABLED (403) before reading anything; nothing is sent or logged", async () => {
    const before = process.env.CLEARLINE_XERO_POSTING;
    delete process.env.CLEARLINE_XERO_POSTING;
    try {
      const id = await nextConfirmation();
      const logged = (await listLedgerPostings(live.fin)).length;
      const off = { ...deps(), xeroPosting: undefined }; // no override: the server setting (unset) decides
      const e = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, off).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(RequestRefused);
      expect(e).toMatchObject({ status: 403, code: "POSTING_DISABLED", message: expect.stringMatching(/^Posting to Xero is turned off on this server\. Nothing was sent\./) });
      // an explicit false wins over the server setting
      process.env.CLEARLINE_XERO_POSTING = "1";
      await expect(postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, { ...deps(), xeroPosting: false })).rejects.toMatchObject({ code: "POSTING_DISABLED" });
      expect(xero.calls).toHaveLength(0);
      expect(await listLedgerPostings(live.fin)).toHaveLength(logged);
      // a role that may not post is still told so first
      await expect(postJournalToXero(live.viewer, { connectionId: connId, proposalId: id }, off)).rejects.toThrow(/does not allow posting/);
    } finally {
      if (before === undefined) delete process.env.CLEARLINE_XERO_POSTING; else process.env.CLEARLINE_XERO_POSTING = before;
    }
  });
});

describe("Post to Xero (mocked Xero)", () => {
  it("success: a payment against the matched invoice from Stablecoin Clearing; the log shows Xero's id", async () => {
    const id = await nextConfirmation();
    const p = await proposal(id);
    const ar = (p.lines as { account: string; amountMinor: string; orderId: string }[]).find((l) => l.account === "accounts_receivable")!;
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "posted", errorCode: null, replayed: false });
    const pay = xero.puts().find((c) => c.path === "/Payments")!;
    expect(pay.body).toMatchObject({ Payments: [{ Invoice: { InvoiceID: `xinv-${ar.orderId}` }, Account: { Code: "090" }, Date: (p.evidenceRefs as { entryDate: string }).entryDate }] });
    expect((pay.body as { Payments: { Amount: number }[] }).Payments[0].Amount * 100).toBe(Number(ar.amountMinor));
    expect(pay.key).toMatch(/^cl-xp-[0-9a-f]{40}-p0$/);
    const log = (await listLedgerPostings(live.fin)).find((x) => x.proposalId === id)!;
    expect(log).toMatchObject({ status: "posted", attempts: 1 });
    expect(log.parts[0]).toMatchObject({ kind: "payment", ref: ar.orderId, externalId: expect.stringMatching(/^pay-/) });
    // checked before sending: Xero's settings, then the invoice
    expect(xero.calls.map((c) => `${c.method} ${c.path}`).slice(0, 3)).toEqual(["GET /Organisation", "GET /Invoices", "PUT /Payments"]);
    // never a token or an amount in the audit row
    const audit = await ownerDb().execute(sql`select details::text as d, summary from audit_events where org_id = ${live.fin.orgId} and action = 'ledger_posting_posted' order by seq desc limit 1`);
    expect(String((audit.rows[0] as { d: string }).d)).not.toMatch(/access-|refresh-|Bearer/);
  });

  it("a duplicate is prevented: posting again sends nothing; the export file leaves the posted journal out", async () => {
    const [id] = (await listLedgerPostings(live.fin)).filter((x) => x.status === "posted").map((x) => x.proposalId);
    const again = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(again).toMatchObject({ status: "posted", replayed: true });
    expect(xero.puts()).toHaveLength(0);
    const month = (await proposal(id)).evidenceRefs as { entryDate: string };
    const f = await journalDraftFile(live.fin, live.entityId, month.entryDate.slice(0, 7), "xero");
    expect(f.body).not.toContain(` | ${id} | `);
    expect(f.skipped).toContainEqual(expect.objectContaining({ id, reason: expect.stringContaining("sent to Xero") }));
  });

  it("a lost answer: Retry sends the same Idempotency-Key, so Xero holds one payment, not two", async () => {
    const id = await nextConfirmation();
    xero.loseNext.add("PUT /Payments");
    const first = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(first).toMatchObject({ status: "failed", errorCode: "XERO_REFUSED" });
    expect(first.error).toMatch(/^Xero refused the payment for invoice .+ \(HTTP 500\)\. Fix it in Xero or in the account mapping, then press Retry\.$/);
    const retry = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(retry).toMatchObject({ status: "posted", attempts: 2 });
    const keys = xero.puts().map((c) => c.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(xero.created.size).toBe(1);
  });

  it("token refresh: an access token about to expire is refreshed first, and the new token is used", async () => {
    const id = await nextConfirmation();
    const d = { ...deps(), now: () => Date.now() + 45 * 60_000 }; // the stand-in's token lasts 30 minutes
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, d);
    expect(r.status).toBe("posted");
    expect(xero.refreshes).toBe(1);
    expect(new Set(xero.calls.map((c) => c.auth))).toEqual(new Set(["Bearer access-refreshed-1"]));
    const [row] = await ownerDb().select().from(t.ledgerConnections).where(eq(t.ledgerConnections.id, connId));
    expect(row.lastRefreshedAt).not.toBeNull();
    expect(row.accessTokenSealed).not.toContain("access-refreshed-1");
  });

  it("a 429 is waited out (Retry-After) and the posting goes through", async () => {
    const id = await nextConfirmation();
    xero.queued.set("PUT /Payments", [res(429, {}, { "retry-after": "3" })]);
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r.status).toBe("posted");
    expect(slept).toEqual([3000]);
    expect(xero.puts().filter((c) => c.path === "/Payments")).toHaveLength(2);
  });

  it("a 429 asking for longer than a minute is not waited out: failed, in plain English, nothing posted", async () => {
    const id = await nextConfirmation();
    xero.queued.set("PUT /Payments", [res(429, {}, { "retry-after": "600" })]);
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "failed", errorCode: "XERO_RATE_LIMITED" });
    expect(r.error).toContain("press Retry later");
    expect(xero.created.size).toBe(0);
  });

  it("lock date: a journal dated on or before Xero's lock date is refused, never re-dated; Retry after unlocking posts it", async () => {
    const id = await nextConfirmation();
    const date = ((await proposal(id)).evidenceRefs as { entryDate: string }).entryDate;
    xero.org.PeriodLockDate = `${date}T00:00:00`;
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "refused", errorCode: "PERIOD_LOCKED" });
    expect(r.error).toContain(`dated ${date}, on or before Xero's lock date ${date}`);
    expect(xero.puts()).toHaveLength(0);
    xero.org.PeriodLockDate = null;
    xero.org.EndOfYearLockDate = "/Date(946684800000+0000)/"; // 2000-01-01: the later of the two counts
    const again = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(again).toMatchObject({ status: "posted", attempts: 2 });
    expect((xero.puts()[0].body as { Payments: { Date: string }[] }).Payments[0].Date).toBe(date);
  });

  it("timezone mismatch and currency mismatch are refused before anything is sent", async () => {
    const id = await nextConfirmation();
    xero.org.Timezone = "GMTSTANDARDTIME";
    const tz = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(tz).toMatchObject({ status: "refused", errorCode: "TIMEZONE_MISMATCH" });
    expect(tz.error).toContain("Xero's timezone is Europe/London but entity ENT-LIVE-SG uses Asia/Singapore");
    xero.org.Timezone = "SINGAPORESTANDARDTIME";
    xero.org.BaseCurrency = "USD";
    const cur = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(cur).toMatchObject({ status: "refused", errorCode: "CURRENCY_MISMATCH" });
    xero.org.BaseCurrency = "SGD";
    expect(xero.puts()).toHaveLength(0);
  });

  it("a journal that is not an approved reconciliation, or with an unmapped account, is refused and logged", async () => {
    const all = await ownerDb().select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, live.fin.orgId), eq(t.merchantJournalProposals.entityId, live.entityId)));
    const notApproved = all.find((j) => j.status !== "superseded" && !approved.includes(j.id) && (j.evidenceRefs as { entryDate?: string }).entryDate)!;
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: notApproved.id }, deps());
    expect(r).toMatchObject({ status: "refused", errorCode: "NOT_APPROVED" });
    expect(r.error).toMatch(/^This journal is not an approved reconciliation yet: it /);
    expect(xero.calls).toHaveLength(0);
    // Viewer and Payment Operations may not post
    await expect(postJournalToXero(live.viewer, { connectionId: connId, proposalId: notApproved.id }, deps())).rejects.toThrow(/does not allow posting/);
    await expect(postJournalToXero(live.ops, { connectionId: connId, proposalId: notApproved.id }, deps())).rejects.toThrow(/does not allow posting/);
  });

  it("split payment: two people approve a split; one Xero payment per invoice, from Stablecoin Clearing", async () => {
    const id = await nextConfirmation();
    const p = await proposal(id);
    const ev = p.evidenceRefs as { providerPaymentIds: string[] };
    const ar = (p.lines as { account: string; amountMinor: string; orderId: string }[]).find((l) => l.account === "accounts_receivable")!;
    const other = [...xero.invoices.keys()].find((o) => o !== ar.orderId)!;
    const part = 1000n; // 10.00 SGD to the other invoice
    const amt = (m: bigint) => `${m / 100n}.${String(m % 100n).padStart(2, "0")}`;
    await saveAllocationDraft(live.ops, ev.providerPaymentIds[0], { allocations: [{ orderId: ar.orderId, amount: amt(BigInt(ar.amountMinor) - part) }, { orderId: other, amount: amt(part) }], ruleId: "M4.split.manual" }, liveKey());
    const sub = (await submitAllocations(live.ops, ev.providerPaymentIds[0], liveKey())).body as { requestId: string; payloadSha256: string };
    await decideAllocation(live.approver, sub.requestId, { decision: "approve", reason: "Customer confirmed the split (fictional).", payloadSha256: sub.payloadSha256 }, liveKey());
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "posted" });
    const pays = xero.puts().filter((c) => c.path === "/Payments").map((c) => (c.body as { Payments: { Invoice: { InvoiceID: string }; Amount: number; Account: { Code: string } }[] }).Payments[0]);
    expect(pays.map((x) => x.Invoice.InvoiceID)).toEqual([`xinv-${ar.orderId}`, `xinv-${other}`]);
    expect(pays.map((x) => Math.round(x.Amount * 100))).toEqual([Number(BigInt(ar.amountMinor) - part), Number(part)]);
    expect(pays.every((x) => x.Account.Code === "090")).toBe(true);
    expect(new Set(xero.puts().map((c) => c.key)).size).toBe(2);
    expect(r.parts.map((x) => x.ref)).toEqual([ar.orderId, other]);
  });

  it("decision 1 (2026-12-08): a manual journal is written to Xero as a DRAFT, never POSTED; no payment for a settlement", async () => {
    const id = settlement();
    await neverSent(id);
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "posted", errorCode: null });
    expect(xero.puts().map((c) => c.path)).toEqual(["/ManualJournals"]);
    const mj = xero.puts()[0];
    expect(mj.key).toMatch(/^cl-xp-[0-9a-f]{40}-mj$/);
    expect((mj.body as { ManualJournals: { Status: string; JournalLines: unknown[] }[] }).ManualJournals.map((m) => m.Status)).toEqual(["DRAFT"]);
    expect(r.parts).toEqual([expect.objectContaining({ kind: "manual_journal", externalId: expect.stringMatching(/^mj-/) })]);
    expect(await inFile(id)).toBe(false);
  });

  it("a posted journal is never also written as a draft journal, and a drafted one is never also posted", async () => {
    const id = settlement(); // posted by the test above
    await refusedWith(draftJournalToLedger(live.fin, { connectionId: connId, proposalId: id }, deps()), "JOURNAL_POSTED");
    expect(xero.puts()).toHaveLength(0);
    // the other way round: drafted first, then Post to Xero refuses and sends nothing
    await neverSent(id);
    const d = await draftJournalToLedger(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(d.status).toBe(201);
    expect(xero.puts().map((c) => c.key)).toEqual([expect.stringMatching(/^cl-jd-/)]);
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "refused", errorCode: "ALREADY_DRAFTED" });
    expect(xero.puts()).toHaveLength(1);
    expect(await inFile(id)).toBe(false);
  });

  it("a posting whose answer was lost still blocks the draft journal and the export file (Xero may hold it)", async () => {
    const id = settlement();
    await neverSent(id);
    expect(await inFile(id)).toBe(true);
    xero.loseNext.add("PUT /ManualJournals");
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r).toMatchObject({ status: "failed" });
    expect(xero.created.size).toBe(1);
    await refusedWith(draftJournalToLedger(live.fin, { connectionId: connId, proposalId: id }, deps()), "JOURNAL_POSTED");
    expect(await inFile(id)).toBe(false);
    // Retry of the posting itself is still allowed, with the same key: still one journal in Xero
    expect((await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps())).status).toBe("posted");
    expect(xero.created.size).toBe(1);
  });

  it("the database refuses the second way into Xero even if both are pressed at once (ledger_send_once)", async () => {
    const id = settlement(); // posted (sent_to_xero) by the test above
    const [pst] = await ownerDb().select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, live.fin.orgId), eq(t.ledgerPostings.proposalId, id)));
    expect(pst.sentToXero).toBe(true);
    const insertDraft = () => ownerDb().execute(sql`insert into ledger_journal_drafts (org_id, connection_id, ledger_tenant_id, entity_id, proposal_id, idempotency_key, request_sha256, posting_rules_version, status, created_by)
      values (${live.fin.orgId}, ${connId}, ${pst.ledgerTenantId}, ${live.entityId}, ${id}, ${`cl-jd-${"a".repeat(40)}`}, ${"b".repeat(64)}, 'PR-000000000000', 'sending', ${live.fin.userId})`);
    await sendOnceRefused(insertDraft());
    // and the other way: a draft exists, so a posting cannot reach "sending"
    await neverSent(id);
    await insertDraft();
    await sendOnceRefused(ownerDb().execute(sql`insert into ledger_postings (org_id, connection_id, ledger_tenant_id, entity_id, proposal_id, idempotency_key, status, created_by)
      values (${live.fin.orgId}, ${connId}, ${pst.ledgerTenantId}, ${live.entityId}, ${id}, ${pst.idempotencyKey}, 'sending', ${live.fin.userId})`));
    // a refused posting (nothing sent) is not blocked, and is not marked sent
    await ownerDb().execute(sql`insert into ledger_postings (org_id, connection_id, ledger_tenant_id, entity_id, proposal_id, idempotency_key, status, error_code, created_by)
      values (${live.fin.orgId}, ${connId}, ${pst.ledgerTenantId}, ${live.entityId}, ${id}, ${pst.idempotencyKey}, 'refused', 'NOT_APPROVED', ${live.fin.userId})`);
    await neverSent(id);
  });

  it("the mapping screen reads the organisation's chart of accounts", async () => {
    const chart = await xeroChartOfAccounts(live.fin, connId, deps());
    expect(chart).toEqual([{ code: "090", name: "Stablecoin Clearing (fictional)", type: "BANK", enablePayments: true }, { code: "404", name: "Bank fees", type: "EXPENSE", enablePayments: false }]);
    expect(await xeroChartOfAccounts(live.viewer, connId, deps())).toBeNull();
  });

  it("B376: \"Post to Xero\" finds a journal's posting however old, past the log's newest-first cap", async () => {
    const all = await listLedgerPostings(live.fin);
    expect(all.length).toBeGreaterThanOrEqual(2);
    const oldest = all[all.length - 1];
    // a log cut to its newest row leaves the oldest posting out (the real cap is POSTING_LOG_LIMIT, 200)...
    expect((await listLedgerPostings(live.fin, 1)).map((x) => x.id)).not.toContain(oldest.id);
    // ...but the journal's own posting is still found, so the screen shows its status, not a "Post to Xero" button
    expect((await ledgerPostingsFor(live.fin, oldest.connectionId, [oldest.proposalId])).map((x) => x.id)).toEqual([oldest.id]);
    expect(await ledgerPostingsFor(live.viewer, oldest.connectionId, [oldest.proposalId])).toHaveLength(1);
    expect(await ledgerPostingsFor(live.fin, oldest.connectionId, [])).toEqual([]);
    expect(await ledgerPostingsFor(live.fin, oldest.connectionId, ["no-such-journal"])).toEqual([]);
  });
});

describe("sync.completed (B125): a receiver is told when a write into Xero finishes", () => {
  const syncs = () => queued(live.fin.orgId, "sync.completed");
  beforeAll(async () => { await listenTo(live.fin.orgId, live.admin.userId, ["sync.completed"]); });

  it("a posting is told once, with the log row's id and its status; posting again tells nothing new", async () => {
    const before = (await syncs()).length;
    const id = await nextConfirmation();
    const r = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(r.status).toBe("posted");
    expect((await syncs()).slice(before)).toEqual([{ record: r.id, entity: live.entityId, status: "posted" }]);
    expect((await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps())).replayed).toBe(true);
    expect((await syncs()).length).toBe(before + 1);
    // nothing about the money in what is queued: the receiver reads the record with its own key
    const row = (await ownerDb().execute(sql`select * from webhook_deliveries where org_id = ${live.fin.orgId} and record_id = ${r.id}`)).rows[0] as Record<string, unknown>;
    expect(Object.values(row).map(String).join(" ")).not.toMatch(/xinv-|pay-|SGD/);
  });

  it("a refusal is told once however often it is pressed; a failure is told too", async () => {
    const all = await ownerDb().select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, live.fin.orgId), eq(t.merchantJournalProposals.entityId, live.entityId)));
    const notApproved = all.find((j) => j.status !== "superseded" && !approved.includes(j.id) && (j.evidenceRefs as { entryDate?: string }).entryDate)!;
    await neverSent(notApproved.id);
    const before = (await syncs()).length;
    const a = await postJournalToXero(live.fin, { connectionId: connId, proposalId: notApproved.id }, deps());
    await postJournalToXero(live.fin, { connectionId: connId, proposalId: notApproved.id }, deps());
    expect((await syncs()).slice(before)).toEqual([{ record: a.id, entity: live.entityId, status: "refused" }]);
    const id = await nextConfirmation();
    xero.queued.set("PUT /Payments", [res(400, { Message: "A validation exception occurred (fictional)" })]);
    const f = await postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(f.status).toBe("failed");
    expect((await syncs()).slice(before + 1)).toEqual([{ record: f.id, entity: live.entityId, status: "failed" }]);
  });

  it("a draft journal written to Xero is told as drafted, with the draft's id", async () => {
    const id = settlement();
    await neverSent(id);
    const before = (await syncs()).length;
    const d = await draftJournalToLedger(live.fin, { connectionId: connId, proposalId: id }, deps());
    expect(d.status).toBe(201);
    expect((await syncs()).slice(before)).toEqual([{ record: d.body.draftId, entity: live.entityId, status: "drafted" }]);
  });

  it("while posting is off nothing is written to Xero, so nothing is told", async () => {
    const before = (await syncs()).length;
    const id = await nextConfirmation();
    await refusedWith(postJournalToXero(live.fin, { connectionId: connId, proposalId: id }, { ...deps(), xeroPosting: false }), "POSTING_DISABLED");
    expect((await syncs()).length).toBe(before);
  });
});

describe("Ledger > Posting log Export CSV (B145)", () => {
  it("holds the screen's postings in its order, with their Xero ids, and is audited with the count and hash only", async () => {
    // one posted (with Xero ids) and one refused (a journal that is not approved), on top of what the log already holds
    const posted = await postJournalToXero(live.fin, { connectionId: connId, proposalId: await nextConfirmation() }, deps());
    expect(posted.status).toBe("posted");
    const all = await ownerDb().select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, live.fin.orgId), eq(t.merchantJournalProposals.entityId, live.entityId)));
    const notApproved = all.find((j) => j.status !== "superseded" && !approved.includes(j.id) && (j.evidenceRefs as { entryDate?: string }).entryDate)!;
    await neverSent(notApproved.id);
    expect((await postJournalToXero(live.fin, { connectionId: connId, proposalId: notApproved.id }, deps())).status).toBe("refused");
    const shown = await listLedgerPostings(live.fin);
    expect(shown.length).toBeGreaterThan(1);
    expect(shown.some((x) => x.status === "refused" && x.error)).toBe(true);
    const r = await ledgerPostingsCsv(live.fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(POSTINGS_CSV_HEADER.join(","));
    expect(r.rows).toBe(shown.length);
    expect(lines.slice(1).map((l) => l.split(",").at(-1))).toEqual(shown.map((x) => x.id));
    for (const x of shown.filter((p) => p.status === "posted")) for (const part of x.parts) if (part.externalId) expect(r.body).toContain(part.externalId);
    expect(r.body).toContain(",Not posted,");
    expect(r.body).not.toMatch(/access-|refresh-|Bearer/);
    const [rec] = (await ownerDb().execute(sql`select actor_user_id, details from audit_events where org_id = ${live.fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`)).rows as { actor_user_id: string; details: unknown }[];
    expect(rec.actor_user_id).toBe(live.fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "ledger_postings", counts: { rows: shown.length }, sha256: r.sha256 });
  });
  it("B384: holds every posting in the log, not only the newest the screen lists", async () => {
    const [{ n }] = (await ownerDb().execute(sql`select count(*)::int as n from ledger_postings where org_id = ${live.fin.orgId}`)).rows as { n: number }[];
    expect(n).toBeGreaterThan(1);
    expect(await countLedgerPostings(live.fin)).toBe(n);
    // a log cut to its newest row (the real cap is POSTING_LOG_LIMIT, 200) lists one; the file still has every posting
    expect(await listLedgerPostings(live.fin, 1)).toHaveLength(1);
    const all = await listLedgerPostings(live.fin, null);
    expect(all).toHaveLength(n);
    const r = await ledgerPostingsCsv(live.fin);
    expect(r.rows).toBe(n);
    expect(r.body.trimEnd().split("\r\n").slice(1).map((l) => l.split(",").at(-1))).toEqual(all.map((x) => x.id));
  });
  it("a member scoped to another entity gets the header only", async () => {
    expect((await ledgerPostingsCsv({ ...live.fin, entityScope: ["ENT-NONE"] })).body).toBe(`${POSTINGS_CSV_HEADER.join(",")}\r\n`);
  });
  it("is refused to a role without exports, and the route needs a session", async () => {
    await expect(ledgerPostingsCsv(live.ops)).rejects.toMatchObject({ status: 403 });
    await expect(ledgerPostingsCsv(live.viewer)).rejects.toMatchObject({ status: 403 });
    const res = await exportPostings(new Request("http://127.0.0.1/api/control/merchant/exports/ledger-postings"));
    expect([401, 403]).toContain(res.status);
  });
});
