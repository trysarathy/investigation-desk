import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { LedgerCallFailed } from "@/lib/accounting/connect/providers";
import { XeroPoster } from "@/lib/accounting/post/poster";
import { can } from "./authz";
import { Decision, IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import { queueSyncCompleted } from "./webhooks";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import type { LedgerReversalEntry } from "./db/ledger-connect-schema";
import { RequestRefused } from "./errors";
import { recordApprovalStatement } from "./integrity/approval-statement";
import { ledgerSession, markReconnect } from "./ledger-connect";
import { POSTING_DISABLED_MESSAGE, plainLedgerError, postingView, withLedgerRetry, xeroPostingEnabled, type PostingDeps } from "./ledger-posting";
import { stampNow } from "./live-clock";
import { AccessDenied, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M6 (B115): take back what Clearline posted to Xero. Finance asks, with a reason; a DIFFERENT Approver approves that
 * exact request (approval_requests kind 'ledger_reversal'); only then does Clearline send Xero's take-back requests
 * (B114: a payment is deleted, a manual journal deleted if still a draft or voided if a person posted it). Each record
 * is noted once Xero confirms it; when all are, the posting becomes 'reversed' (final, drizzle/0128). A failure leaves
 * the posting 'posted' with the reason; "Retry reversal" sends only what is not taken back yet, with the same keys.
 * Behind the same switch as posting (CLEARLINE_XERO_POSTING), so nothing is reversed on the live app before F2.
 */
const KIND = "ledger_reversal";
const inTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>, read = false) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, read ? { read: true } : undefined);
const need = (ctx: TenantContext, p: Parameters<typeof can>[1], what: string) => { if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow ${what}.`); };
const enabled = (deps: PostingDeps) => { if (!(deps.xeroPosting ?? xeroPostingEnabled())) throw new RequestRefused(403, "POSTING_DISABLED", POSTING_DISABLED_MESSAGE); };

export const ReversalInput = z.object({ postingId: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict();
interface ReversalPayload { postingId: string; entityId: string; proposalId: string; ledgerTenantId: string; records: { kind: string; ref: string; externalId: string }[]; reason: string; version: number }

async function postingFor(tx: Tx, ctx: TenantContext, postingId: string, lock = false) {
  const q = tx.select().from(t.ledgerPostings).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.id, postingId)));
  const [p] = lock ? await q.for("update") : await q;
  if (!p) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, p.entityId);
  return p;
}

/** Finance asks for one posted journal to be taken back out of Xero. Nothing is sent until a second person approves. */
export async function requestLedgerReversal(ctx: TenantContext, input: z.input<typeof ReversalInput>, idempotencyKey: string, deps: PostingDeps = {}) {
  need(ctx, "accounting_prepare", "asking for a Xero posting to be reversed");
  enabled(deps);
  const i = ReversalInput.parse(input), key = IdempotencyKey.parse(idempotencyKey);
  return inTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "ledger_reversal_request", ...i }, async () => {
    const p = await postingFor(tx, ctx, i.postingId, true);
    if (p.status !== "posted") throw new RequestRefused(409, "NOT_POSTED", p.status === "reversed" ? "This posting is already reversed in Xero." : `This posting is ${p.status.replace("_", " ")}. Only a fully posted journal is reversed; fix or retry it first.`);
    const mine = and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, p.id));
    const prior = await tx.select().from(t.approvalRequests).where(mine).for("update");
    if (prior.some((r) => r.status === "approved")) throw new RequestRefused(409, "REVERSAL_APPROVED", "Reversing this posting is already approved. Use Retry reversal if it did not finish.");
    await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: stampNow() }).where(and(mine, eq(t.approvalRequests.status, "pending")));
    const payload: ReversalPayload = {
      postingId: p.id, entityId: p.entityId, proposalId: p.proposalId, ledgerTenantId: p.ledgerTenantId, reason: i.reason,
      records: (p.parts ?? []).filter((x) => x.externalId).map((x) => ({ kind: x.kind, ref: x.ref, externalId: x.externalId! })),
      version: prior.reduce((m, x) => Math.max(m, x.version), 0) + 1,
    };
    const payloadSha256 = createHash("sha256").update(canonical(payload)).digest("hex");
    const [req] = await tx.insert(t.approvalRequests).values({ orgId: ctx.orgId, subjectKind: KIND, subjectId: p.id, version: payload.version, payload, payloadSha256, requestedBy: ctx.userId }).returning();
    await serverAudit(tx, ctx, "ledger_reversal_requested", "merchant_journal_proposal", p.proposalId, `Asked to reverse the Xero posting of ${p.proposalId} (${payload.records.length} record(s)), for a second person's approval: ${i.reason}`, { requestId: req.id, postingId: p.id, payloadSha256 });
    return { status: 201, body: { requestId: req.id, payloadSha256, ...payload } };
  }));
}

/** A different Approver approves or rejects the exact request. An approval then sends the take-back requests to Xero. */
export async function decideLedgerReversal(ctx: TenantContext, requestId: string, input: z.infer<typeof Decision>, idempotencyKey: string, deps: PostingDeps = {}) {
  need(ctx, "decide_approval", "deciding approvals");
  const d = Decision.parse(input), key = IdempotencyKey.parse(idempotencyKey);
  if (d.decision === "approve") enabled(deps); // a rejection sends nothing, so it is allowed with posting off

  const decided = await inTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "ledger_reversal_decide", requestId, ...d }, async () => {
    const [req] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId))).for("update");
    if (!req || req.subjectKind !== KIND) throw new AccessDenied(404, "Not found.");
    const pl = req.payload as ReversalPayload;
    requireEntity(ctx, pl.entityId);
    if (req.requestedBy === ctx.userId) throw new RequestRefused(409, "MAKER_CANNOT_APPROVE", "You asked for this reversal; another approver must decide it.");
    if (req.status !== "pending") throw new RequestRefused(409, "REQUEST_CLOSED", `This request is ${req.status}.`);
    if (req.payloadSha256 !== d.payloadSha256) throw new RequestRefused(409, "VERSION_MISMATCH", "The request changed since you reviewed it. Review the current version.");
    if (d.decision === "approve" && (await postingFor(tx, ctx, pl.postingId)).status !== "posted") throw new RequestRefused(409, "NOT_POSTED", "This posting is no longer posted; nothing to reverse.");
    const [dec] = await tx.insert(t.approvalDecisions).values({ orgId: ctx.orgId, requestId, decidedBy: ctx.userId, decision: d.decision, reason: d.reason, payloadSha256: d.payloadSha256 }).returning();
    await recordApprovalStatement(tx, ctx, req, dec);
    const status = d.decision === "approve" ? "approved" : "rejected";
    await tx.update(t.approvalRequests).set({ status, closedAt: stampNow() }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId)));
    await serverAudit(tx, ctx, `ledger_reversal_${status}`, "merchant_journal_proposal", pl.proposalId, `${status === "approved" ? "Approved" : "Rejected"} reversing the Xero posting of ${pl.proposalId}, decided by a second person: ${d.reason}`, { requestId, postingId: pl.postingId, payloadSha256: d.payloadSha256 });
    return { status: 200, body: { requestId, status, postingId: pl.postingId } };
  }));
  const posting = decided.body.status === "approved" ? await runLedgerReversal(ctx, decided.body.postingId, deps) : null;
  return { status: decided.status, replayed: decided.replayed, body: { ...decided.body, posting } };
}

/** Send what is not taken back yet (also "Retry reversal"). Needs an approved request; returns the posting with any error. */
export async function runLedgerReversal(ctx: TenantContext, postingId: string, deps: PostingDeps = {}) {
  if (!can(ctx.role, "accounting_prepare") && !can(ctx.role, "decide_approval")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow reversing a Xero posting.`);
  enabled(deps);
  const { p, conn } = await inTx(ctx, async (tx) => {
    const p = await postingFor(tx, ctx, postingId);
    const [ok] = await tx.select({ id: t.approvalRequests.id }).from(t.approvalRequests)
      .where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, p.id), eq(t.approvalRequests.status, "approved"))).orderBy(desc(t.approvalRequests.version)).limit(1);
    if (!ok && p.status === "posted") throw new RequestRefused(409, "REVERSAL_NOT_APPROVED", "Reversing this posting has not been approved by a second person. Nothing was sent.");
    const [conn] = await tx.select().from(t.ledgerConnections).where(and(eq(t.ledgerConnections.orgId, ctx.orgId), eq(t.ledgerConnections.id, p.connectionId)));
    return { p, conn };
  }, true);
  if (p.status === "reversed") return { ...postingView(p), reversalError: null };
  if (p.status !== "posted") throw new RequestRefused(409, "NOT_POSTED", "This posting is not posted; nothing to reverse.");
  if (!conn || conn.status !== "active" || conn.tenantId !== p.ledgerTenantId) throw new RequestRefused(409, "LEDGER_RECONNECT", "Reconnect the same Xero organisation this journal was posted to, then press Retry reversal. Nothing was sent.");
  const poster = new XeroPoster(await ledgerSession(ctx, conn.id, deps));
  const done = new Set((p.reversal ?? []).map((r) => r.idempotencyKey));
  // the journal first, then the payments: the reverse of the order they were posted in
  const todo = [...(p.parts ?? [])].filter((x) => x.externalId && !done.has(x.idempotencyKey)).reverse();
  let row = p;
  for (const x of todo) {
    try {
      const r = await withLedgerRetry(deps, () => poster.reverse({ kind: x.kind, externalId: x.externalId!, idempotencyKey: `${x.idempotencyKey}-rv` }));
      row = await inTx(ctx, async (tx) => {
        const cur = await postingFor(tx, ctx, p.id, true);
        if (cur.reversal.some((e) => e.idempotencyKey === x.idempotencyKey)) return cur;
        const entry: LedgerReversalEntry = { idempotencyKey: x.idempotencyKey, ledgerStatus: r.ledgerStatus, at: stampNow().toISOString() };
        const [out] = await tx.update(t.ledgerPostings).set({ reversal: [...cur.reversal, entry] }).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.id, p.id))).returning();
        return out;
      });
    } catch (e) {
      if (e instanceof LedgerCallFailed && e.kind === "reconnect") await markReconnect(ctx, conn.id, e.message);
      const err = plainLedgerError(e, x);
      await inTx(ctx, (tx) => serverAudit(tx, ctx, "ledger_reversal_failed", "merchant_journal_proposal", p.proposalId, `Reversing the Xero posting of ${p.proposalId} stopped: ${err.code}.`, { postingId: p.id, code: err.code }));
      const message = err.message.includes("press Retry") ? err.message.replace("press Retry", "press Retry reversal") : `${err.message} Then press Retry reversal.`;
      return { ...postingView(row), reversalError: { code: err.code, message } };
    }
  }
  row = await inTx(ctx, async (tx) => {
    const cur = await postingFor(tx, ctx, p.id, true);
    if (cur.status === "reversed") return cur;
    const [out] = await tx.update(t.ledgerPostings).set({ status: "reversed", reversedAt: stampNow() }).where(and(eq(t.ledgerPostings.orgId, ctx.orgId), eq(t.ledgerPostings.id, p.id))).returning();
    await serverAudit(tx, ctx, "ledger_posting_reversed", "merchant_journal_proposal", p.proposalId, `Reversed in Xero: ${out.reversal.length} record(s) taken back.`, { postingId: p.id, externalIds: (out.parts ?? []).map((y) => y.externalId).filter(Boolean) });
    await queueSyncCompleted(tx, out.id, out.entityId, "reversed");
    return out;
  });
  return { ...postingView(row), reversalError: null };
}

/** For the posting log: the reversal request of each posting that has one open or approved. */
export async function reversalStates(ctx: TenantContext, postingIds: string[]): Promise<Map<string, "pending" | "approved">> {
  // B376: only the postings the screen lists, however old (before: the newest 500 reversal requests of the organisation)
  if (!can(ctx.role, "read") || postingIds.length === 0) return new Map();
  const rows = await inTx(ctx, (tx) => tx.select({ id: t.approvalRequests.subjectId, status: t.approvalRequests.status }).from(t.approvalRequests)
    .where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), inArray(t.approvalRequests.subjectId, postingIds))).orderBy(desc(t.approvalRequests.version)), true);
  const out = new Map<string, "pending" | "approved">();
  for (const r of rows) if (!out.has(r.id) && (r.status === "pending" || r.status === "approved")) out.set(r.id, r.status);
  return out;
}
