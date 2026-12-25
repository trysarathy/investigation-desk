import "server-only";
import { and, asc, eq, gt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { API_KEY_RE, apiLogPath, type ApiScope } from "@/lib/clearline/api-keys";
import { apiTransfer, decodeCursor, encodeCursor, type ApiTransfer } from "@/lib/clearline/api-v1/transfers";
import { allocationMatchSource, apiException, apiInvoice, apiMatch, apiWallet, decodeKey, encodeKey, type ApiException, type ApiInvoice, type ApiMatch, type ApiWallet } from "@/lib/clearline/api-v1/records";
import { EXCEPTION_TYPES } from "@/lib/clearline/merchant/close-cockpit";
import { tokenKey } from "@/lib/clearline/merchant/config";
import type { MatchRecord } from "@/lib/clearline/merchant";
import { explainMatch } from "@/lib/clearline/merchant/explain";
import { matchReasons } from "@/lib/clearline/merchant/match-reason";
import { differenceNeedsRate, minorOrNull, unknownFiat } from "@/lib/clearline/merchant/fiat-value";
import { allocationOnlyInvoices, approvedAllocationStates, type ApprovedAllocationState } from "./allocations";
import { hashApiKey } from "./api-keys";
import { clientIp } from "./client-ip";
import { openRows } from "./crypto/fields";
import { database } from "./db/client";
import * as t from "./db/schema";
import { exceptionQueue } from "./exception-queue";
import { invoicesList } from "./invoices";
import { walletsView } from "./wallets";
import { json } from "./http";
import { partsOf } from "./merchant-ui";
import { count, LIMITS, underLimit } from "./rate-limit";
import { inEntityScope, resolveTenant, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M5 part 2: the /v1 API's one door. A request proves itself with `Authorization: Bearer <key>` only: a session cookie
 * is never read, so a signed-in browser cannot be made to call it. The database answers which organisation, member and
 * scopes the key opens (drizzle/0117); every read then runs as that member under row-level security. Every unusable key
 * gets the same answer. The key is never logged.
 */
class ApiRefused extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) => json(status, { error: { code, message } }, headers);
const tooMany = (scope: "api_key_use" | "api_key_refused_ip") => fail(429, "RATE_LIMITED", "Too many requests. Try again later.", { "Retry-After": String(LIMITS[scope].windowSeconds) });

export async function apiV1(req: Request, scope: ApiScope, run: (ctx: TenantContext, query: URLSearchParams) => Promise<unknown>): Promise<Response> {
  const started = Date.now();
  let keyId: string | null = null, res: Response;
  try {
    const ip = clientIp(req.headers);
    if (!(await underLimit("api_key_refused_ip", ip))) return tooMany("api_key_refused_ip");
    const key = /^Bearer ([\x21-\x7e]{1,200})$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
    const found = API_KEY_RE.test(key) ? (await database().execute(sql`select key_id, org_slug, user_id, scopes from app_use_api_key(${hashApiKey(key)})`)).rows[0] : undefined;
    if (!found) { await count("api_key_refused_ip", ip); return fail(401, "INVALID_API_KEY", "Send a working API key as Authorization: Bearer <key>.", { "WWW-Authenticate": "Bearer" }); }
    const k = found as { key_id: string; org_slug: string; user_id: string; scopes: string[] };
    keyId = k.key_id;
    if (!(await underLimit("api_key_use", k.key_id))) res = tooMany("api_key_use");
    else {
      await count("api_key_use", k.key_id);
      if (!k.scopes.includes(scope)) res = fail(403, "SCOPE_REQUIRED", `This key does not have the scope ${scope}.`);
      else {
        const ctx = await resolveTenant({ userId: k.user_id, name: "API key", email: "" }, k.org_slug);
        res = json(200, await run(ctx, new URL(req.url).searchParams));
      }
    }
  } catch (e) {
    if (e instanceof ApiRefused) res = fail(e.status, e.code, e.message);
    else {
      console.error("clearline-control: api v1 error", e instanceof Error ? e.name : typeof e);
      res = fail(500, "INTERNAL", "Something went wrong. Nothing was changed.");
    }
  }
  if (keyId) await logRequest(keyId, req, res.status, Date.now() - started);
  return res;
}

/** The Developers "Logs" tab (drizzle/0133, B121): the key's organisation, the path without its query, status and time. Never fails the request. */
async function logRequest(keyId: string, req: Request, status: number, ms: number) {
  const path = apiLogPath(new URL(req.url).pathname);
  if (!path) return;
  try { await database().execute(sql`select app_log_api_request(${keyId}::uuid, ${req.method === "HEAD" ? "HEAD" : "GET"}, ${path}, ${status}::int, ${Math.round(ms)}::int)`); }
  catch (e) { console.error("clearline-control: api v1 log not written", e instanceof Error ? e.name : typeof e); }
}

const Query = z.object({ network: z.string().regex(/^[a-z0-9_-]{1,40}$/).optional(), limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().min(1).max(200)).default(50), cursor: z.string().min(1).max(400).optional() }).strict();

/** One page of on-chain transfers, newest first; a provider's claims are left out in the query. */
export async function apiTransfers(ctx: TenantContext, params: URLSearchParams): Promise<{ data: ApiTransfer[]; next_cursor: string | null }> {
  const q = Query.safeParse(Object.fromEntries(params));
  if (!q.success) throw new ApiRefused(400, "INVALID_PARAMETER", "Parameters: network, limit (1 to 200) and cursor.");
  const { network, limit, cursor } = q.data;
  const after = cursor ? decodeCursor(cursor) : null;
  if (cursor && !after) throw new ApiRefused(400, "INVALID_CURSOR", "The cursor is not one this API returned.");
  const c = t.chainTransfers, at = sql`date_trunc('milliseconds', ${c.blockTime})`, tx_ = sql`lower(${c.txHash})`;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    // one row per transfer: a chain read wins over a recorded copy of the same (network, hash, log index)
    const keys = tx.selectDistinctOn([sql`date_trunc('milliseconds', ${c.blockTime})`, c.network, sql`lower(${c.txHash})`, c.logIndex]).from(c)
      .where(and(eq(c.orgId, ctx.orgId), ne(c.source, "provider_export"), network ? eq(c.network, network) : undefined,
        after ? sql`(${at}, ${c.network}, ${tx_}, ${c.logIndex}) < (${after.at}::timestamptz, ${after.network}, ${after.tx}, ${after.log}::int)` : undefined))
      .orderBy(sql`${at} desc`, sql`${c.network} desc`, sql`${tx_} desc`, sql`${c.logIndex} desc`, sql`(${c.source} = 'chain_client') desc`).limit(limit + 1);
    const found = await keys, page = await openRows(tx, ctx.orgId, "chain_transfers", found.slice(0, limit));
    const symbols = new Map((await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig)).map((x) => [tokenKey(x.network, x.contract), x.symbol]));
    const last = page.at(-1);
    return {
      data: page.map((f) => apiTransfer(f, symbols.get(tokenKey(f.network, f.tokenContract)) ?? null)),
      next_cursor: found.length > limit && last ? encodeCursor({ at: last.blockTime.toISOString(), network: last.network, tx: last.txHash.toLowerCase(), log: last.logIndex }) : null,
    };
  }, { read: true });
}

/**
 * B184: one transfer by the id GET /v1/transfers returns (network:tx_hash:log_index), the id a match carries in
 * transfer_ids and an exception in transfer_id. Same rows and the same rule as the list: a provider's claim is never a
 * transfer, and a chain read wins over a recorded copy of the same transfer, so the answer equals the list's row. The
 * hash is compared as the list compares it (lower case). Another organisation or unknown = 404; no query parameters.
 */
export async function apiTransferById(ctx: TenantContext, id: string, params: URLSearchParams): Promise<ApiTransfer> {
  if ([...params.keys()].length) throw new ApiRefused(400, "INVALID_PARAMETER", "This endpoint takes no parameters.");
  const m = /^([a-z0-9_-]{1,40}):([^:\s]{1,120}):(\d{1,9})$/.exec(id);
  const missing = () => new ApiRefused(404, "NOT_FOUND", "No transfer with this id in this workspace.");
  if (!m) throw missing();
  const [, network, hash, log] = m, c = t.chainTransfers;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const found = await tx.select().from(c)
      .where(and(eq(c.orgId, ctx.orgId), ne(c.source, "provider_export"), eq(c.network, network), sql`lower(${c.txHash}) = ${hash.toLowerCase()}`, eq(c.logIndex, Number(log))))
      .orderBy(sql`(${c.source} = 'chain_client') desc`).limit(1);
    const [f] = await openRows(tx, ctx.orgId, "chain_transfers", found);
    if (!f) throw missing();
    const symbols = new Map((await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig).where(eq(t.tokenConfig.network, f.network)))
      .map((x) => [tokenKey(x.network, x.contract), x.symbol]));
    return apiTransfer(f, symbols.get(tokenKey(f.network, f.tokenContract)) ?? null);
  }, { read: true });
}

const Paged = z.object({ limit: Query.shape.limit, cursor: Query.shape.cursor });
const MatchQuery = Paged.extend({ status: z.enum(["matched", "matched_with_difference", "suggested_for_review", "exception"]).optional(), entity_id: z.string().min(1).max(64).optional() }).strict();
const ExceptionQuery = Paged.extend({ status: z.enum(["open", "investigating", "resolved", "written_off"]).optional(), type: z.string().refine((v) => EXCEPTION_TYPES.includes(v)).optional(), entity_id: z.string().min(1).max(64).optional() }).strict();
const INVOICE_STATES = ["open", "part_paid", "review", "exception", "paid", "paid_difference", "overpaid", "void"] as const;
const InvoiceQuery = Paged.extend({ status: z.enum(INVOICE_STATES).optional(), entity_id: z.string().min(1).max(64).optional() }).strict();
const WalletQuery = Paged.extend({ status: z.enum(["active", "removed"]).optional(), network: z.string().min(1).max(32).optional(), entity_id: z.string().min(1).max(64).optional() }).strict();
/** The checked query, and the last key of the page before (null on the first page). */
function pageQuery<T extends z.ZodType<{ cursor?: string }>>(schema: T, params: URLSearchParams, names: string, keys: number): { q: z.output<T>; after: string[] | null } {
  const q = schema.safeParse(Object.fromEntries(params));
  if (!q.success) throw new ApiRefused(400, "INVALID_PARAMETER", `Parameters: ${names}, limit (1 to 200) and cursor.`);
  const after = q.data.cursor ? decodeKey(q.data.cursor, keys) : null;
  if (q.data.cursor && !after) throw new ApiRefused(400, "INVALID_CURSOR", "The cursor is not one this API returned.");
  return { q: q.data, after };
}

type MatchRow = typeof t.matchRecords.$inferSelect;
/** The stored decision as the public match. The reason is the engine's own sentence; an amount with no recorded rate is null. */
function matchOf(m: MatchRow, entityId: string, issuedAt: Date, utcOffsetMinutes: number, approved: ApprovedAllocationState | null = null): ApiMatch {
  const p = partsOf(m), l = p.ledger, unknown = unknownFiat(l), diffs = p.explanation.differences;
  const unvalued = diffs.filter((d) => differenceNeedsRate(d.type, l));
  const sentence = explainMatch({ orderId: m.orderId, chain: p.chain, ledger: { ...l, invoice: { ...l.invoice, amountMinor: BigInt(l.invoice.amountMinor) } },
    explanation: { ...p.explanation, differences: diffs.map((d) => ({ ...d, amountMinor: BigInt(d.amountMinor) })) } } as unknown as MatchRecord).sentence;
  return apiMatch({
    orderId: m.orderId, entityId, decision: m.decision, ruleId: m.ruleId, settled: m.settled, decidedAt: m.computedAt, currency: l.invoice.currency,
    facts: matchReasons({ decision: m.decision, differences: diffs.length, transfers: p.chain.transfers, records: p.provider.records as unknown as { transferRef?: { network: string; txHash: string } }[], issuedAt: issuedAt.toISOString(), utcOffsetMinutes }),
    // a difference that has no value must not be written as "0.00": its stored reason says what it is
    reason: m.decision === "matched_with_difference" && unvalued.length ? `Matched to ${m.orderId} with a difference within your policy: ${diffs.map((d) => d.reason).join("; ")}` : sentence,
    invoiceMinor: minorOrNull(unknown.invoice, l.invoice.amountMinor), creditedMinor: minorOrNull(unknown.invoice, l.creditedMinor), openMinor: minorOrNull(unknown.open, l.openBalanceMinor),
    differences: diffs.map((d) => ({ type: d.type, amountMinor: minorOrNull(differenceNeedsRate(d.type, l), d.amountMinor), currency: d.currency })), transfers: p.chain.transfers,
    approved,
  });
}

/** One page of match decisions, by invoice id, so a new decision never moves a row to another page. */
export async function apiMatches(ctx: TenantContext, params: URLSearchParams): Promise<{ data: ApiMatch[]; next_cursor: string | null }> {
  const { q, after } = pageQuery(MatchQuery, params, "status, entity_id", 1);
  return matchesPage(ctx, q, after ? after[0] : null, null);
}

/**
 * B180: one match by its invoice id (the id a payment.matched webhook carries in data.id), built by the same code as the
 * list, so its decision, reasons and amounts are the same. An id the member cannot see (another organisation, outside
 * the member's entities, unknown, or an invoice nobody matched) is "not found" in every case. No query parameters.
 */
export async function apiMatchById(ctx: TenantContext, id: string, params: URLSearchParams): Promise<ApiMatch> {
  if ([...params.keys()].length) throw new ApiRefused(400, "INVALID_PARAMETER", "This endpoint takes no parameters.");
  const { data } = id ? await matchesPage(ctx, { limit: 1 }, null, id) : { data: [] };
  const found = data.find((x) => x.invoice_id === id);
  if (!found) throw new ApiRefused(404, "NOT_FOUND", "No match for this invoice id in this workspace.");
  return found;
}

async function matchesPage(ctx: TenantContext, q: { status?: string; entity_id?: string; limit: number }, afterId: string | null, only: string | null) {
  const after = afterId === null ? null : [afterId];
  const m = t.matchRecords, i = t.invoices, id = sql`${m.orderId} collate "C"`;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const e = t.merchantEntities;
    const rows = await tx.select({ m, entityId: i.entityId, issuedAt: i.issuedAt, offset: e.utcOffsetMinutes, amountMinor: i.amountMinor, currency: i.currency }).from(m).innerJoin(i, and(eq(i.orgId, m.orgId), eq(i.orderId, m.orderId)))
      .innerJoin(e, and(eq(e.orgId, i.orgId), eq(e.id, i.entityId)))
      .where(and(eq(m.orgId, ctx.orgId), q.status ? eq(m.decision, q.status) : undefined, q.entity_id ? eq(i.entityId, q.entity_id) : undefined, after ? gt(id, after[0]) : undefined, only !== null ? eq(m.orderId, only) : undefined))
      .orderBy(asc(id)).limit(q.limit + 1);
    // B123: invoices only people matched (no run record) are listed too, in the same id order
    const byHand = q.status && q.status !== "matched" && q.status !== "matched_with_difference" && q.status !== "suggested_for_review" ? []
      : await allocationOnlyInvoices(tx, ctx, { after: after ? after[0] : null, limit: q.limit + 1, entityId: q.entity_id, ...(only !== null ? { orderId: only } : {}) });
    const approved = await approvedAllocationStates(tx, ctx, [...rows.map((r) => ({ orderId: r.m.orderId, entityId: r.entityId, amountMinor: r.amountMinor, currency: r.currency })), ...byHand]);
    // ids first, so a row dropped below (scope, status, nothing counted any more) never hides the next page
    const all = [...rows.map((r) => ({ id: r.m.orderId, entityId: r.entityId, out: () => [matchOf(r.m, r.entityId, r.issuedAt, r.offset, approved.get(r.m.orderId) ?? null)] })),
      ...byHand.map((inv) => ({ id: inv.orderId, entityId: inv.entityId, out: () => {
        const a = approved.get(inv.orderId);
        if (!a || inv.amountMinor === null || !inv.currency) return [];
        const src = allocationMatchSource({ ...inv, amountMinor: inv.amountMinor, currency: inv.currency }, a);
        return !q.status || src.decision === q.status ? [apiMatch(src)] : [];
      } }))].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    const page = all.slice(0, q.limit);
    return { data: page.filter((r) => inEntityScope(ctx, r.entityId)).flatMap((r) => r.out()), next_cursor: all.length > q.limit ? encodeKey([page.at(-1)!.id]) : null };
  }, { read: true });
}

/** One page of exceptions, oldest first: the same rows, status words and suggestions as the Exceptions screen. */
export async function apiExceptions(ctx: TenantContext, params: URLSearchParams): Promise<{ data: ApiException[]; next_cursor: string | null }> {
  const { q, after } = pageQuery(ExceptionQuery, params, "status, type, entity_id", 2);
  const { exceptions } = await exceptionQueue(ctx); // sorted by opened time, then id
  const rows = exceptions.filter((e) => (!q.status || e.queueStatus === q.status) && (!q.type || e.type === q.type) && (!q.entity_id || e.entityId === q.entity_id)
    && (!after || (e.openedAt.localeCompare(after[0]) || e.id.localeCompare(after[1])) > 0));
  const page = rows.slice(0, q.limit), last = page.at(-1);
  return { data: page.map(apiException), next_cursor: rows.length > q.limit && last ? encodeKey([last.openedAt, last.id]) : null };
}

/**
 * B179: one exception by its id (the id an exception.created webhook carries in data.id), from the same queue as the
 * list and the Exceptions screen, so its words, status and suggestion are the same. An id the member cannot see (another
 * organisation, outside the member's entities, unknown) is "not found" in every case. No query parameters are taken.
 */
export async function apiExceptionById(ctx: TenantContext, id: string, params: URLSearchParams): Promise<ApiException> {
  if ([...params.keys()].length) throw new ApiRefused(400, "INVALID_PARAMETER", "This endpoint takes no parameters.");
  const { exceptions } = await exceptionQueue(ctx);
  const e = exceptions.find((x) => x.id === id);
  if (!e) throw new ApiRefused(404, "NOT_FOUND", "No exception with this id in this workspace.");
  return apiException(e);
}

/**
 * B133: one page of invoices, newest first (issued time, then id, both descending), the same rows, status words and open
 * amounts as the Invoices screen. The member's entity scope is kept (invoicesList); the cursor is the last row's key.
 */
export async function apiInvoices(ctx: TenantContext, params: URLSearchParams): Promise<{ data: ApiInvoice[]; next_cursor: string | null }> {
  const { q, after } = pageQuery(InvoiceQuery, params, "status, entity_id", 2);
  // code-point order in both keys, so the cursor never depends on a database collation
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const newerFirst = (x: { issuedAt: string; orderId: string }, y: { issuedAt: string; orderId: string }) => cmp(y.issuedAt, x.issuedAt) || cmp(y.orderId, x.orderId);
  const rows = (await invoicesList(ctx)).filter((i) => (!q.status || i.state === q.status) && (!q.entity_id || i.entityId === q.entity_id)
    && (!after || newerFirst({ issuedAt: after[0], orderId: after[1] }, i) < 0)).sort(newerFirst);
  const page = rows.slice(0, q.limit), last = page.at(-1);
  return { data: page.map(apiInvoice), next_cursor: rows.length > q.limit && last ? encodeKey([last.issuedAt, last.orderId]) : null };
}

/**
 * B181: one invoice by its id (the invoice_id in GET /v1/matches and a payment.matched webhook's data.id, and the id in
 * GET /v1/invoices), from the same rows as the list and the Invoices screen (invoicesList), so its status words and open
 * amount are identical. An id the member cannot see (another organisation, outside the member's entities, unknown) is
 * "not found" in every case. No query parameters.
 */
export async function apiInvoiceById(ctx: TenantContext, id: string, params: URLSearchParams): Promise<ApiInvoice> {
  if ([...params.keys()].length) throw new ApiRefused(400, "INVALID_PARAMETER", "This endpoint takes no parameters.");
  const found = id ? (await invoicesList(ctx)).find((i) => i.orderId === id) : undefined;
  if (!found) throw new ApiRefused(404, "NOT_FOUND", "No invoice with this id in this workspace.");
  return apiInvoice(found);
}

/**
 * B139: one page of the wallets the organisation listed (the Wallets screen's Listed and Removed tabs, walletsView), by
 * id. Addresses only seen in transfers are not listed. The member's entity scope is kept; the cursor is the last id.
 */
export async function apiWallets(ctx: TenantContext, params: URLSearchParams): Promise<{ data: ApiWallet[]; next_cursor: string | null }> {
  const { q, after } = pageQuery(WalletQuery, params, "status, network, entity_id", 1);
  const rows = (await listedWallets(ctx))
    .filter(({ w, removed }) => (!q.status || (q.status === "removed") === removed) && (!q.network || w.network === q.network) && (!q.entity_id || w.entityId === q.entity_id)
      && (!after || w.id > after[0]))
    // code-point order, so the cursor never depends on a database collation
    .sort((a, b) => (a.w.id < b.w.id ? -1 : a.w.id > b.w.id ? 1 : 0));
  const page = rows.slice(0, q.limit), last = page.at(-1);
  return { data: page.map(({ w, removed }) => apiWallet({ ...w, removed })), next_cursor: rows.length > q.limit && last ? encodeKey([last.w.id]) : null };
}

/** The Wallets screen's Listed and Removed rows that have an id (walletsView, entity scope kept), for the list and one wallet. */
async function listedWallets(ctx: TenantContext) {
  const view = await walletsView(ctx, Date.now());
  return [...view.rows.listed.map((w) => ({ w, removed: false })), ...view.rows.removed.map((w) => ({ w, removed: true }))]
    .filter((r): r is { w: typeof r.w & { id: string }; removed: boolean } => r.w.id !== null);
}

/**
 * B182: one listed wallet by its id (the id GET /v1/wallets returns), from the same rows as the list and the Wallets
 * screen, so its status and how far it is read are the same. An id the member cannot see (another organisation,
 * outside the member's entities, unknown) is "not found" in every case. No query parameters.
 */
export async function apiWalletById(ctx: TenantContext, id: string, params: URLSearchParams): Promise<ApiWallet> {
  if ([...params.keys()].length) throw new ApiRefused(400, "INVALID_PARAMETER", "This endpoint takes no parameters.");
  const found = id ? (await listedWallets(ctx)).find((r) => r.w.id === id) : undefined;
  if (!found) throw new ApiRefused(404, "NOT_FOUND", "No wallet with this id in this workspace.");
  return apiWallet({ ...found.w, removed: found.removed });
}
