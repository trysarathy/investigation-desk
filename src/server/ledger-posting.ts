import "server-only";
import { createHash } from "node:crypto";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { findInvoicesByNumber, readPostingSettings, readXeroAccounts, type LedgerSession, type XeroInvoiceRef, type XeroPostingSettings } from "@/lib/accounting/connect/api";
import { LedgerCallFailed } from "@/lib/accounting/connect/providers";
import { RateLimited } from "@/lib/accounting/connect/rate-limit";
import { planXeroPosting, PlanRefused, type PlanLine, type XeroPlan } from "@/lib/accounting/post/xero-plan";
import { LedgerPostRefused, XeroPoster, type PostingRequest } from "@/lib/accounting/post/poster";
import { plainAmount } from "@/lib/clearline/exports/journal-drafts";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant/journal";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import type { LedgerPostingPart } from "./db/schema";
import { can } from "./authz";
import { serverAudit } from "./control";
import { queueSyncCompleted } from "./webhooks";
import { RequestRefused } from "./errors";
import { reconciliationApprovals } from "./exports";
import { ledgerSession, markReconnect, sendOnce, signedPostingRulesVersion, xeroPostingEnabled, type LedgerDeps } from "./ledger-connect";
import { AccessDenied, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * feat/xero-part2: "Post to Xero" (docs/POSTING_RULES.md §0, approved 2026-12-08). Finance posts ONE approved journal
 * proposal to the connected Xero organisation:
 *   - Payments against the matched invoices (one per approved split allocation), from the Stablecoin Clearing account;
 *   - one manual journal for the rest (fees, write-offs, overpayments, rounding, refunds, bank), if any, written as a
 *     DRAFT in Xero (decision 1, changed 2026-12-08): a person reviews and posts it there.
 * A journal goes into Xero one way only: posted here, or written as a draft journal (ledger-connect.ts), never both;
 * the database enforces it (ledger_send_once, drizzle/0107).
 * Refused, with the reason in plain English in the posting log, unless ALL hold: the posting rules are signed; the
 * journal is proposed or approved and an approved reconciliation (§0.6) or an approved split; it was not drafted or
 * exported another way; every account is mapped; Xero's base currency and timezone equal the entity's; its date is
 * after Xero's lock dates; every invoice is open in Xero, in that currency, with enough due.
 * Never twice: one posting row per journal and Xero organisation (a unique index), one Idempotency-Key per Xero record
 * (<key>-p<n>, <key>-mj); a Retry sends only the records Xero has no id for yet, with the same keys. A 429 waits for
 * Retry-After (up to a minute, three tries) before it fails. Audit rows hold ids and counts, never a token or amount.
 */

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const tenantTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);
const tenantRead = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, { read: true });
const POSTABLE = ["proposed", "approved"];
const STALE_SEND_MS = 120_000;
const MAX_TRIES = 3;
const MAX_WAIT_S = 60;

// fix/xero-draft-journal-gated: the switch moved to ledger-connect (it also gates the draft journal write); re-exported here.
export { xeroPostingEnabled };
export const POSTING_DISABLED_MESSAGE = "Posting to Xero is turned off on this server. Nothing was sent. The journal stays a proposal: use the accounting export file, or ask the operator to turn posting on.";

export interface PostingDeps extends LedgerDeps { sleep?: (ms: number) => Promise<void>; /** overrides CLEARLINE_XERO_POSTING (tests) */ xeroPosting?: boolean }
export const PostInput = z.object({ connectionId: z.string().uuid(), proposalId: z.string().min(1).max(200) }).strict();

type Ev = { entryDate?: string | null; memo?: string; orderIds?: string[]; providerPaymentIds?: string[]; txHashes?: string[]; requiresApprovalOf?: string | null };
type StoredLine = { side: "debit" | "credit"; account: string; amountMinor: string; orderId?: string };

class Refusal extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** A Xero amount as minor units of the currency, exactly (no float). */
function minorOf(text: string, cur: string): bigint {
  const dp = FIAT_DECIMALS[cur as FiatCurrency];
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (dp === undefined || !m || (m[3] ?? "").replace(/0+$/, "").length > dp) throw new Refusal("XERO_AMOUNT", "Xero returned an amount Clearline cannot read exactly; nothing was posted.");
  const v = BigInt(m[2] + (m[3] ?? "").padEnd(dp, "0").slice(0, dp));
  return m[1] ? -v : v;
}

/** The key of a journal's posting to one Xero organisation: the same on every retry. */
export const postingKey = (orgId: string, tenantId: string, proposalId: string) => `cl-xp-${sha256(`${orgId}|${tenantId}|${proposalId}`).slice(0, 40)}`;

/** Wait out a 429 (Xero's Retry-After, or Clearline's own limiter) up to MAX_WAIT_S, MAX_TRIES times; then give up. */
export async function withLedgerRetry<T>(deps: PostingDeps, fn: () => Promise<T>): Promise<T> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      const wait = e instanceof RateLimited ? e.retryAfterSeconds : e instanceof LedgerCallFailed && e.kind === "rate_limited" ? e.retryAfterSeconds ?? 60 : undefined;
      if (wait === undefined || attempt >= MAX_TRIES || wait > MAX_WAIT_S) throw e;
      await sleep(Math.max(1, wait) * 1000);
    }
  }
}

/** Plain English for anything a posting attempt threw. */
export function plainLedgerError(e: unknown, part?: LedgerPostingPart): { code: string; message: string } {
  const what = part ? (part.kind === "payment" ? `the payment for invoice ${part.ref}` : "the manual journal") : "Xero";
  if (e instanceof Refusal || e instanceof PlanRefused) return { code: e.code, message: e.message };
  if (e instanceof RateLimited) return { code: "XERO_RATE_LIMITED", message: `Xero is limiting how often Clearline may call it. Nothing more was sent; press Retry in ${e.retryAfterSeconds} seconds.` };
  if (e instanceof LedgerCallFailed) {
    if (e.kind === "rate_limited") return { code: "XERO_RATE_LIMITED", message: `Xero asked Clearline to slow down${e.retryAfterSeconds ? ` for ${e.retryAfterSeconds} seconds` : ""}. Nothing more was sent; press Retry later.` };
    if (e.kind === "reconnect") return { code: "XERO_RECONNECT", message: "Xero no longer accepts this connection (expired or removed). An Admin must reconnect Xero on this page, then press Retry." };
    const detail = e.message.includes(": ") ? e.message.slice(e.message.indexOf(": ") + 2) : "";
    return { code: "XERO_REFUSED", message: `Xero refused ${what}${detail ? `: ${detail}` : ` (HTTP ${e.status})`}. Fix it in Xero or in the account mapping, then press Retry.` };
  }
  if (e instanceof LedgerPostRefused) return { code: e.code, message: e.message };
  if (e instanceof RequestRefused) return { code: e.code, message: e.message };
  return { code: "XERO_ERROR", message: `Sending ${what} to Xero failed for an unexpected reason. Nothing was changed in Clearline; check Xero, then press Retry.` };
}

/**
 * Post one journal proposal to Xero (also the Retry button). Returns the posting log row. Throws RequestRefused only
 * for "not allowed / not found" and POSTING_DISABLED (CLEARLINE_XERO_POSTING not set); every other refusal is recorded in the posting log and returned with its reason.
 */
export async function postJournalToXero(ctx: TenantContext, input: z.input<typeof PostInput>, deps: PostingDeps = {}) {
  if (!can(ctx.role, "accounting_prepare")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow posting to Xero.`);
  if (!(deps.xeroPosting ?? xeroPostingEnabled())) throw new RequestRefused(403, "POSTING_DISABLED", POSTING_DISABLED_MESSAGE);
  const v = PostInput.parse(input);
  const [conn] = await tenantRead(ctx, (tx) => tx.select().from(t.ledgerConnections).where(and(eq(t.ledgerConnections.orgId, ctx.orgId), eq(t.ledgerConnections.id, v.connectionId))));
  if (!conn) throw new AccessDenied(404, "Not found.");
  if (conn.provider !== "xero") throw new RequestRefused(409, "LEDGER_NOT_XERO", "Clearline posts to Xero only. QuickBooks Online posting is not built; use the accounting export file.");
  if (conn.status !== "active" || !conn.tenantId) throw new RequestRefused(409, conn.status === "disconnected" ? "LEDGER_DISCONNECTED" : "LEDGER_RECONNECT", "Connect Xero (and choose its organisation) first.");
  const tenantId = conn.tenantId;
  const key = postingKey(ctx.orgId, tenantId, v.proposalId);

  // 1. Everything Clearline can check itself, in one transaction; the posting row is created or claimed here.
  const prep = await tenantTx(ctx, async (tx) => {
    const [p] = await tx.select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), eq(t.merchantJournalProposals.id, v.proposalId)));
    if (!p) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, p.entityId);
    const [prior] = await tx.select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.ledgerTenantId, tenantId), eq(t.ledgerPostings.proposalId, p.id))).for("update");
    if (prior?.status === "posted") return { replay: prior } as const;
    // v4 M6 (B115): taken back out of Xero; a correction is a new journal, never this one sent again
    if (prior?.status === "reversed") throw new RequestRefused(409, "POSTING_REVERSED", "This journal was posted to Xero and then reversed. Clearline does not send it again; make a new journal for the correction.");
    if (prior?.status === "sending" && Date.now() - prior.updatedAt.getTime() < STALE_SEND_MS) throw new RequestRefused(409, "POSTING_IN_PROGRESS", "This journal is being posted to Xero now. Wait a minute, then refresh.");
    if (prior && prior.connectionId !== conn.id) throw new Refusal("POSTED_THROUGH_OTHER_CONNECTION", "This journal was sent to this Xero organisation through an earlier connection. Check it in Xero; Clearline will not send it again.");
    try {
      const ev = p.evidenceRefs as Ev;
      const version = await signedPostingRulesVersion(tx, ctx.orgId);
      if (!version) throw new Refusal("POSTING_RULES_UNSIGNED", "The posting rules are not signed for this organisation. An Admin signs them on the Posting rules page; nothing is posted until then.");
      if (!POSTABLE.includes(p.status)) throw new Refusal("JOURNAL_NOT_POSTABLE", `This journal is ${p.status}. Only a proposed or approved journal is posted (an exported one may already be in Xero by file).`);
      const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, p.entityId)));
      if (!ent) throw new AccessDenied(404, "Not found.");
      const [draft] = await tx.select({ s: t.ledgerJournalDrafts.status }).from(t.ledgerJournalDrafts)
        .where(and(eq(t.ledgerJournalDrafts.orgId, ctx.orgId), eq(t.ledgerJournalDrafts.ledgerTenantId, tenantId), eq(t.ledgerJournalDrafts.proposalId, p.id)));
      // any draft attempt, failed ones too: a failed draft's answer may have been lost while Xero kept the journal
      if (draft) throw new Refusal("ALREADY_DRAFTED", draft.s === "failed"
        ? "This journal was sent to Xero as a draft journal before, and that attempt failed; Xero may still hold it. Check Xero and retry the draft there; Clearline will not also post it."
        : "This journal was already written to Xero as a DRAFT manual journal. Post or delete that draft in Xero; Clearline will not post it a second time.");
      if (!ev.entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(ev.entryDate)) throw new Refusal("NO_POSTING_DATE", "This journal has no posting date (no block time or bank value date), so it cannot be posted.");
      const lines = (p.lines as StoredLine[]).map((l): PlanLine => ({ side: l.side, account: l.account, amountMinor: BigInt(l.amountMinor), orderId: l.orderId }));
      // An approved split (two people, drizzle/0103) of this journal's one payment is its reconciliation.
      const payId = p.id.startsWith("JP-CONF-") && ev.providerPaymentIds?.length === 1 ? ev.providerPaymentIds[0] : null;
      const alloc = payId ? await tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.providerPaymentId, payId), eq(t.paymentAllocations.status, "approved"))) : [];
      if (alloc.length) {
        if (ev.requiresApprovalOf) throw new Refusal("NOT_APPROVED", `This journal waits for ${ev.requiresApprovalOf} to be approved.`);
        if (alloc.some((a) => a.currency !== p.currency)) throw new Refusal("CURRENCY_MISMATCH", "An approved split allocation is in another currency than the journal; nothing was posted.");
      } else {
        const ok = (await reconciliationApprovals(tx, ctx, p.entityId, [{ ...ev, id: p.id, lines }]))({ ...ev, id: p.id, lines });
        if (!ok.approved) throw new Refusal("NOT_APPROVED", `This journal is not an approved reconciliation yet: it ${ok.reason}.`);
      }
      const plan = planXeroPosting({ journalId: p.id, lines, split: alloc.length ? alloc.map((a) => ({ orderId: a.orderId, amountMinor: a.amountMinor })) : null });
      const maps = await tx.select().from(t.ledgerAccountMaps).where(and(eq(t.ledgerAccountMaps.orgId, ctx.orgId), eq(t.ledgerAccountMaps.connectionId, conn.id)));
      const code = new Map(maps.map((m) => [m.clearlineAccount, m.ledgerAccountCode]));
      const unmapped = plan.accounts.filter((a) => !code.has(a));
      if (unmapped.length) throw new Refusal("ACCOUNT_UNMAPPED", `Map these accounts to Xero accounts first: ${unmapped.map((a) => MERCHANT_ACCOUNTS[a as keyof typeof MERCHANT_ACCOUNTS] ?? a).join(", ")}.`);
      return { send: { p, ev, ent, plan, code: Object.fromEntries(code) as Record<string, string>, version, prior: prior ?? null } } as const;
    } catch (e) {
      if (!(e instanceof Refusal || e instanceof PlanRefused)) throw e;
      return { refused: { code: e.code, message: e.message, entityId: p.entityId, prior: prior ?? null } } as const;
    }
  });
  if ("replay" in prep && prep.replay) return view(prep.replay, true);
  if ("refused" in prep && prep.refused) return record(ctx, conn.id, tenantId, key, v.proposalId, prep.refused.entityId, prep.refused.prior, { status: "refused", code: prep.refused.code, message: prep.refused.message });

  const { p, ev, ent, plan, code, version, prior } = (prep as Extract<typeof prep, { send: unknown }>).send;
  const parts0 = buildParts(plan, p.currency, key, prior?.parts ?? []);
  const fail = (status: "refused" | "failed" | "partly_posted", c: { code: string; message: string }, parts = parts0) =>
    record(ctx, conn.id, tenantId, key, p.id, p.entityId, prior, { status: parts.some((x) => x.externalId) ? "partly_posted" : status, code: c.code, message: c.message, parts });

  // 2. Xero's side: settings and invoices, read fresh (lock dates and amounts due move).
  let s: LedgerSession;
  let settings: XeroPostingSettings;
  let invoices: Map<string, XeroInvoiceRef>;
  try {
    s = await ledgerSession(ctx, conn.id, deps);
    settings = await withLedgerRetry(deps, () => readPostingSettings(s));
    if (s.config.env === "sandbox" && !settings.isDemoCompany) throw new Refusal("NOT_DEMO_COMPANY", "This Xero organisation is not a Demo Company. In this build Clearline posts only to the Xero Demo Company.");
    if (settings.baseCurrency !== p.currency || ent.functionalCurrency !== p.currency) throw new Refusal("CURRENCY_MISMATCH", `Xero's base currency is ${settings.baseCurrency || "unknown"} but entity ${ent.id} keeps its books in ${ent.functionalCurrency}. Clearline converts nothing; nothing was posted.`);
    if (!settings.timezone) throw new Refusal("TIMEZONE_UNKNOWN", "Clearline does not recognise the Xero organisation's timezone, so it cannot be sure of the posting date. Nothing was posted.");
    if (settings.timezone !== ent.timezone) throw new Refusal("TIMEZONE_MISMATCH", `Xero's timezone is ${settings.timezone} but entity ${ent.id} uses ${ent.timezone}. Posting dates would differ, so nothing was posted. Make them the same, then press Retry.`);
    const lock = [settings.periodLockDate, settings.endOfYearLockDate].filter((d): d is string => !!d).sort().at(-1) ?? null;
    if (lock && ev.entryDate! <= lock) throw new Refusal("PERIOD_LOCKED", `The journal is dated ${ev.entryDate}, on or before Xero's lock date ${lock}. Clearline never moves the date: unlock the period in Xero, or post a correction in an open period.`);
    const pending = parts0.filter((x) => x.kind === "payment" && !x.externalId);
    invoices = await withLedgerRetry(deps, () => findInvoicesByNumber(s, [...new Set(pending.map((x) => x.ref))]));
    for (const x of pending) {
      const inv = invoices.get(x.ref);
      if (!inv) throw new Refusal("INVOICE_NOT_IN_XERO", `Invoice ${x.ref} is not in this Xero organisation. Nothing was posted.`);
      if (inv.type !== "ACCREC" || inv.status !== "AUTHORISED") throw new Refusal("INVOICE_NOT_OPEN", `Invoice ${x.ref} is ${inv.status.toLowerCase() || "not open"} in Xero, so no payment can be applied. Nothing was posted.`);
      if (inv.currency !== p.currency) throw new Refusal("CURRENCY_MISMATCH", `Invoice ${x.ref} is in ${inv.currency} in Xero, not ${p.currency}. Nothing was posted.`);
      const due = minorOf(inv.amountDue, p.currency), amt = minorOf(x.amount, p.currency);
      if (due < amt) throw new Refusal("INVOICE_AMOUNT_DUE", `Invoice ${x.ref} has ${inv.amountDue} due in Xero, less than the ${x.amount} payment. Check Xero for a payment recorded there already. Nothing was posted.`);
    }
  } catch (e) {
    if (e instanceof LedgerCallFailed && e.kind === "reconnect") await markReconnect(ctx, conn.id, e.message);
    const c = plainLedgerError(e);
    return fail(e instanceof Refusal ? "refused" : "failed", c);
  }

  // 3. Claim the posting (status sending, request hash fixed once Xero holds any record), then send what is missing.
  const requests = parts0.map((x): PostingRequest => request(x, plan, code, invoices, p.id, ev, p.currency));
  const requestSha = sha256(JSON.stringify({ tenant: tenantId, requests: requests.map((r) => ({ ...r, idempotencyKey: undefined })) }));
  if (prior?.requestSha256 && prior.requestSha256 !== requestSha && (prior.parts ?? []).some((x) => x.externalId)) {
    return fail("refused", { code: "JOURNAL_CHANGED", message: "Part of this journal is already in Xero, and what would be sent now differs (a mapping or the journal changed). Check Xero and correct it there; Clearline will not send a changed version." });
  }
  let row;
  try {
    row = await record(ctx, conn.id, tenantId, key, p.id, p.entityId, prior, { status: "sending", code: null, message: null, parts: parts0, requestSha, version });
  } catch (e) {
    // the database's one-way-into-Xero guard: a draft journal of this journal was written a moment ago
    if (!sendOnce(e)) throw e;
    return fail("refused", { code: "ALREADY_DRAFTED", message: "This journal was written to Xero as a DRAFT manual journal just now. Clearline will not post it a second time." });
  }
  const parts = parts0.map((x) => ({ ...x }));
  const poster = new XeroPoster(s);
  for (const [i, x] of parts.entries()) {
    if (x.externalId) continue;
    try {
      const r = await withLedgerRetry(deps, () => poster.post(requests[i]));
      x.externalId = r.externalId;
      await tenantTx(ctx, (tx) => tx.update(t.ledgerPostings).set({ parts }).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.id, row.id))));
    } catch (e) {
      if (e instanceof LedgerCallFailed && e.kind === "reconnect") await markReconnect(ctx, conn.id, e.message);
      return fail(parts.some((y) => y.externalId) ? "partly_posted" : "failed", plainLedgerError(e, x), parts);
    }
  }
  return record(ctx, conn.id, tenantId, key, p.id, p.entityId, prior, { status: "posted", code: null, message: null, parts, requestSha, version });
}

function buildParts(plan: XeroPlan, cur: string, key: string, previous: LedgerPostingPart[]): LedgerPostingPart[] {
  const prev = new Map(previous.map((x) => [x.idempotencyKey, x]));
  const keep = (x: LedgerPostingPart) => {
    const old = prev.get(x.idempotencyKey);
    return old?.externalId && old.kind === x.kind && old.ref === x.ref && old.amount === x.amount ? { ...x, externalId: old.externalId } : x;
  };
  const out: LedgerPostingPart[] = plan.payments.map((pay, i) => keep({ kind: "payment", ref: pay.orderId, amount: plainAmount(pay.amountMinor, cur), idempotencyKey: `${key}-p${i}`, externalId: null }));
  if (plan.journal) {
    const debits = plan.journal.filter((l) => l.signedMinor > 0n).reduce((sum, l) => sum + l.signedMinor, 0n);
    out.push(keep({ kind: "manual_journal", ref: "journal", amount: plainAmount(debits, cur), idempotencyKey: `${key}-mj`, externalId: null }));
  }
  return out;
}

function request(x: LedgerPostingPart, plan: XeroPlan, code: Record<string, string>, invoices: Map<string, XeroInvoiceRef>, journalId: string, ev: Ev, cur: string): PostingRequest {
  const tx = ev.txHashes?.[0] ? ` · tx ${ev.txHashes[0]}` : "";
  if (x.kind === "payment") {
    return { idempotencyKey: x.idempotencyKey, kind: "payment", date: ev.entryDate!, currency: cur, reference: `Clearline ${journalId}${tx}`, invoiceId: invoices.get(x.ref)?.invoiceId ?? "",
      lines: [{ account: code.provider_clearing, amount: x.amount, description: `Payment of ${x.ref}` }] };
  }
  return { idempotencyKey: x.idempotencyKey, kind: "manual_journal", date: ev.entryDate!, currency: cur, reference: `Clearline ${journalId}: ${ev.memo ?? ""}`.slice(0, 4000),
    lines: plan.journal!.map((l) => ({ account: code[l.account], amount: plainAmount(l.signedMinor, cur), description: `${MERCHANT_ACCOUNTS[l.account as keyof typeof MERCHANT_ACCOUNTS] ?? l.account} (${journalId})` })) };
}

interface Outcome { status: t.LedgerPostingStatus; code: string | null; message: string | null; parts?: LedgerPostingPart[]; requestSha?: string; version?: string }

/** Insert or update the posting log row, with an audit row (ids, status and code only). */
async function record(ctx: TenantContext, connectionId: string, tenantId: string, key: string, proposalId: string, entityId: string, prior: typeof t.ledgerPostings.$inferSelect | null, o: Outcome) {
  const row = await tenantTx(ctx, async (tx) => {
    const [cur] = await tx.select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.idempotencyKey, key))).for("update");
    const values = {
      status: o.status, errorCode: o.code, error: o.message?.slice(0, 500) ?? null, ...(o.parts ? { parts: o.parts } : {}), ...(o.requestSha ? { requestSha256: o.requestSha } : {}),
      ...(o.version ? { postingRulesVersion: o.version } : {}), postedAt: o.status === "posted" ? new Date() : null,
    };
    let out;
    if (cur) {
      [out] = await tx.update(t.ledgerPostings).set({ ...values, attempts: o.status === "sending" ? cur.attempts + (prior ? 1 : 0) : cur.attempts })
        .where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.id, cur.id))).returning();
    } else {
      [out] = await tx.insert(t.ledgerPostings).values({ orgId: ctx.orgId, connectionId, ledgerTenantId: tenantId, entityId, proposalId, idempotencyKey: key, createdBy: ctx.userId, ...values }).returning();
    }
    if (o.status !== "sending") {
      await serverAudit(tx, ctx, `ledger_posting_${o.status}`, "merchant_journal_proposal", proposalId,
        o.status === "posted" ? `Posted to Xero: ${(o.parts ?? []).length} record(s).` : `Posting to Xero ${o.status.replace("_", " ")}: ${o.code}.`,
        { connectionId, postingId: out.id, idempotencyKey: key, code: o.code, externalIds: (out.parts ?? []).map((x: LedgerPostingPart) => x.externalId).filter(Boolean) });
      // v4 M6 (B125): once per outcome; pressing again for the same refusal tells the receiver nothing new
      if (!(cur && cur.status === o.status && cur.errorCode === o.code)) await queueSyncCompleted(tx, out.id, entityId, o.status as Exclude<typeof o.status, "sending">);
    }
    return out;
  });
  return view(row, false);
}

function view(r: typeof t.ledgerPostings.$inferSelect, replayed: boolean) {
  return {
    id: r.id, proposalId: r.proposalId, entityId: r.entityId, connectionId: r.connectionId, status: r.status, errorCode: r.errorCode, error: r.error,
    parts: (r.parts ?? []).map((x) => ({ kind: x.kind, ref: x.ref, amount: x.amount, externalId: x.externalId })), attempts: r.attempts,
    postingRulesVersion: r.postingRulesVersion, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), postedAt: r.postedAt?.toISOString() ?? null, replayed,
    reversal: (r.reversal ?? []).map((x) => ({ idempotencyKey: x.idempotencyKey, ledgerStatus: x.ledgerStatus, at: x.at })), reversedAt: r.reversedAt?.toISOString() ?? null,
  };
}
export const postingView = (r: typeof t.ledgerPostings.$inferSelect) => view(r, false);
export type LedgerPostingView = ReturnType<typeof view>;

/** The most postings Ledger > Posting log lists; the screen says so when it is reached (B376) and its Export CSV holds every one (B384). */
export const POSTING_LOG_LIMIT = 200;

/** The posting log: newest first, for the entities this member may see (entity scope applies in the database). `null` = every posting (B384, Export CSV). */
export async function listLedgerPostings(ctx: TenantContext, limit: number | null = POSTING_LOG_LIMIT): Promise<LedgerPostingView[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const rows = await tenantRead(ctx, async (tx) => {
    const q = tx.select().from(t.ledgerPostings).where(eq(t.ledgerPostings.orgId, ctx.orgId)).orderBy(desc(t.ledgerPostings.updatedAt), desc(t.ledgerPostings.id));
    return limit === null ? await q : await q.limit(limit);
  });
  return rows.map((r) => view(r, false));
}

/** B384: how many postings the log holds for the entities this member may see, so the screen can say "the newest 200 of N". */
export async function countLedgerPostings(ctx: TenantContext): Promise<number> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const [r] = await tenantRead(ctx, (tx) => tx.select({ n: count() }).from(t.ledgerPostings).where(eq(t.ledgerPostings.orgId, ctx.orgId)));
  return Number(r?.n ?? 0);
}

/**
 * B376: the postings of these journal proposals on one connection, however old. "Post to Xero" asks this for the
 * journals it lists, so a journal posted before the newest POSTING_LOG_LIMIT still shows its status instead of a
 * "Post to Xero" button. Entity scope applies in the database, as for the log.
 */
export async function ledgerPostingsFor(ctx: TenantContext, connectionId: string, proposalIds: string[]): Promise<LedgerPostingView[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  if (proposalIds.length === 0) return [];
  const P = t.ledgerPostings;
  const rows = await tenantRead(ctx, (tx) => tx.select().from(P).where(and(eq(P.orgId, ctx.orgId), eq(P.connectionId, connectionId), inArray(P.proposalId, proposalIds))));
  return rows.map((r) => view(r, false));
}

/**
 * The connected Xero organisation's chart of accounts for the mapping screen, or null when it cannot be read now (the
 * screen then takes typed codes). Read only; never throws for a ledger failure.
 */
export async function xeroChartOfAccounts(ctx: TenantContext, connectionId: string, deps: PostingDeps = {}) {
  if (!can(ctx.role, "accounting_prepare")) return null;
  try {
    const s = await ledgerSession(ctx, connectionId, deps);
    if (s.config.provider !== "xero") return null;
    return await readXeroAccounts(s);
  } catch { return null; }
}
