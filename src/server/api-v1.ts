import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { API_KEY_RE, type ApiScope } from "@/lib/clearline/api-keys";
import { apiTransfer, decodeCursor, encodeCursor, type ApiTransfer } from "@/lib/clearline/api-v1/transfers";
import { hashApiKey } from "./api-keys";
import { clientIp } from "./client-ip";
import { openRows } from "./crypto/fields";
import { database } from "./db/client";
import * as t from "./db/schema";
import { json } from "./http";
import { count, LIMITS, underLimit } from "./rate-limit";
import { resolveTenant, withTenant, type TenantContext } from "./tenant";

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
  try {
    const ip = clientIp(req.headers);
    if (!(await underLimit("api_key_refused_ip", ip))) return tooMany("api_key_refused_ip");
    const key = /^Bearer ([\x21-\x7e]{1,200})$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
    const found = API_KEY_RE.test(key) ? (await database().execute(sql`select key_id, org_slug, user_id, scopes from app_use_api_key(${hashApiKey(key)})`)).rows[0] : undefined;
    if (!found) { await count("api_key_refused_ip", ip); return fail(401, "INVALID_API_KEY", "Send a working API key as Authorization: Bearer <key>.", { "WWW-Authenticate": "Bearer" }); }
    const k = found as { key_id: string; org_slug: string; user_id: string; scopes: string[] };
    if (!(await underLimit("api_key_use", k.key_id))) return tooMany("api_key_use");
    await count("api_key_use", k.key_id);
    if (!k.scopes.includes(scope)) return fail(403, "SCOPE_REQUIRED", `This key does not have the scope ${scope}.`);
    const ctx = await resolveTenant({ userId: k.user_id, name: "API key", email: "" }, k.org_slug);
    return json(200, await run(ctx, new URL(req.url).searchParams));
  } catch (e) {
    if (e instanceof ApiRefused) return fail(e.status, e.code, e.message);
    console.error("clearline-control: api v1 error", e instanceof Error ? e.name : typeof e);
    return fail(500, "INTERNAL", "Something went wrong. Nothing was changed.");
  }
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
    const symbols = new Map((await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig)).map((x) => [`${x.network}|${x.contract.toLowerCase()}`, x.symbol]));
    const last = page.at(-1);
    return {
      data: page.map((f) => apiTransfer(f, symbols.get(`${f.network}|${f.tokenContract.toLowerCase()}`) ?? null)),
      next_cursor: found.length > limit && last ? encodeCursor({ at: last.blockTime.toISOString(), network: last.network, tx: last.txHash.toLowerCase(), log: last.logIndex }) : null,
    };
  }, { read: true });
}
