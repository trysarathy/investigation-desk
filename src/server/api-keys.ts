import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { API_KEY_DAYS, API_SCOPES, apiKeyMode, apiKeyStatus, apiLogCsvRows, type ApiKeyStatus } from "@/lib/clearline/api-keys";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { can } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import * as t from "./db/schema";
import type { Tx } from "./db/client";
import { RequestRefused } from "./errors";
import { AccessDenied, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M5 part 1 (brief §8, mockup 07-developers): an organisation's API keys. Only an Admin with access to every entity
 * lists, creates, rotates or revokes one; the database checks it again and does the write (drizzle/0116). The key is
 * returned once, by the request that made it: it is never stored (only its SHA-256), never logged, never in the audit
 * log and never in the saved idempotent answer, so repeating the request does not show it again.
 */
export const managesApiKeys = (ctx: Pick<TenantContext, "role" | "entityScope">) => can(ctx.role, "manage_members") && ctx.entityScope === null;
function requireAdmin(ctx: TenantContext) {
  if (!managesApiKeys(ctx)) throw new AccessDenied(403, "Only an Admin with access to every entity manages API keys.");
}

export interface ApiKeyRow { id: string; name: string; prefix: string; last4: string; scopes: string[]; createdAt: string; createdBy: string; expiresAt: string; lastUsedAt: string | null; replaced: boolean; status: ApiKeyStatus }

export async function listApiKeys(ctx: TenantContext, now = Date.now()): Promise<ApiKeyRow[]> {
  requireAdmin(ctx);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const rows = await tx.select({ k: t.apiKeys, by: t.users.name }).from(t.apiKeys).innerJoin(t.users, eq(t.users.id, t.apiKeys.createdBy))
      .where(eq(t.apiKeys.orgId, ctx.orgId)).orderBy(desc(t.apiKeys.createdAt));
    return rows.map(({ k, by }) => {
      const expiresAt = k.expiresAt.toISOString(), revokedAt = k.revokedAt?.toISOString() ?? null;
      return { id: k.id, name: k.name, prefix: k.prefix, last4: k.last4, scopes: k.scopes, createdAt: k.createdAt.toISOString(), createdBy: by, expiresAt,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null, replaced: k.replacedBy !== null, status: apiKeyStatus({ expiresAt, revokedAt, replacedBy: k.replacedBy }, now) };
    });
  }, { read: true });
}

export const hashApiKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
async function newKey(tx: Tx, orgId: string) {
  const [org] = await tx.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, orgId));
  const key = `cl_${apiKeyMode(org.dataMode)}_${randomBytes(24).toString("hex")}`;
  return { key, prefix: key.slice(0, 12), last4: key.slice(-4), sha256: hashApiKey(key) };
}

const KeyId = z.object({ keyId: z.string().uuid() }).strict();
export const CreateApiKey = z.object({
  name: z.string().trim().min(1, "Give the key a name.").max(60),
  scopes: z.array(z.enum(API_SCOPES)).min(1, "Choose at least one scope.").max(API_SCOPES.length).refine((s) => new Set(s).size === s.length, "Each scope once."),
  days: z.coerce.number().refine((d) => (API_KEY_DAYS as readonly number[]).includes(d), "Choose 30, 90, 180 or 365 days."),
}).strict();

type Made = { id: string; name: string; prefix: string; last4: string };
/** Runs `make` once per idempotency key; the key itself is added to the first answer only, outside what is saved. */
async function issue(ctx: TenantContext, idempotencyKey: string, request: object, make: (tx: Tx, k: Awaited<ReturnType<typeof newKey>>) => Promise<Made>) {
  requireAdmin(ctx);
  const idem = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    let key: string | null = null;
    const r = await idempotent(tx, ctx, idem, request, async () => {
      const k = await newKey(tx, ctx.orgId);
      const body = await make(tx, k);
      key = k.key;
      return { status: 201, body };
    });
    return { status: r.status, body: { ...r.body, key: key as string | null }, replayed: r.replayed };
  });
}

export function createApiKey(ctx: TenantContext, input: unknown, idempotencyKey: string) {
  requireAdmin(ctx);
  const i = CreateApiKey.parse(input);
  return issue(ctx, idempotencyKey, { op: "api_key_create", ...i }, async (tx, k) => {
    const scopes = sql.join(i.scopes.map((x) => sql`${x}`), sql`, `);
    const r = await tx.execute(sql`select app_create_api_key(${i.name}, ${k.prefix}, ${k.last4}, ${k.sha256}, array[${scopes}]::text[], ${i.days}::int) as id`);
    const id = (r.rows[0] as { id: string | null }).id;
    if (!id) throw new RequestRefused(409, "API_KEY_LIMIT", "This organisation already has 20 working keys. Revoke one first.");
    await serverAudit(tx, ctx, "api_key_created", "api_key", id, `API key ${k.prefix}…${k.last4} created`, { keyId: id, scopes: i.scopes, days: i.days });
    return { id, name: i.name, prefix: k.prefix, last4: k.last4 };
  });
}

export function rotateApiKey(ctx: TenantContext, input: unknown, idempotencyKey: string) {
  requireAdmin(ctx);
  const { keyId } = KeyId.parse(input);
  return issue(ctx, idempotencyKey, { op: "api_key_rotate", keyId }, async (tx, k) => {
    const r = await tx.execute(sql`select app_rotate_api_key(${keyId}::uuid, ${k.prefix}, ${k.last4}, ${k.sha256}) as id`);
    const id = (r.rows[0] as { id: string | null }).id;
    if (!id) throw new AccessDenied(404, "Not found.");
    const [row] = await tx.select({ name: t.apiKeys.name }).from(t.apiKeys).where(eq(t.apiKeys.id, id));
    await serverAudit(tx, ctx, "api_key_rotated", "api_key", id, `API key ${k.prefix}…${k.last4} replaces an older key, which stops within 24 hours`, { keyId: id, replaces: keyId });
    return { id, name: row.name, prefix: k.prefix, last4: k.last4 };
  });
}

export async function revokeApiKey(ctx: TenantContext, input: unknown, idempotencyKey: string) {
  requireAdmin(ctx);
  const { keyId } = KeyId.parse(input), idem = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, idem, { op: "api_key_revoke", keyId }, async () => {
    const r = await tx.execute(sql`select app_revoke_api_key(${keyId}::uuid) as ok`);
    if ((r.rows[0] as { ok?: boolean }).ok !== true) throw new AccessDenied(404, "Not found.");
    await serverAudit(tx, ctx, "api_key_revoked", "api_key", keyId, "An Admin revoked an API key", { keyId });
    return { status: 200, body: { id: keyId, revoked: true } };
  }));
}

export type ApiLogRow = { id: number; at: string; keyName: string; key: string; method: string; path: string; status: number; durationMs: number };
export const API_LOG_LIMIT = 200;
/** The Developers "Logs" tab (drizzle/0133, B121): the newest requests made with this organisation's keys, last 30 days. */
export async function listApiRequests(ctx: TenantContext, limit = API_LOG_LIMIT): Promise<ApiLogRow[]> {
  requireAdmin(ctx);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const l = t.apiRequestLog, k = t.apiKeys;
    const rows = await tx.select({ l, name: k.name, prefix: k.prefix, last4: k.last4 }).from(l)
      .innerJoin(k, and(eq(k.orgId, l.orgId), eq(k.id, l.keyId)))
      .where(eq(l.orgId, ctx.orgId)).orderBy(desc(l.at), desc(l.id)).limit(limit);
    return rows.map(({ l: r, name, prefix, last4 }) => ({ id: r.id, at: r.at.toISOString(), keyName: name, key: `${prefix}…${last4}`, method: r.method, path: r.path, status: r.status, durationMs: r.durationMs }));
  }, { read: true });
}

/**
 * B381: how many requests the log keeps for this organisation (30 days, drizzle/0133) and how many of them were refused
 * (any answer outside 2xx, as `apiLogResult`), so the Logs tab counts all of them rather than only the newest
 * API_LOG_LIMIT it lists. Same reader and same rule as the list: an Admin with every entity.
 */
export async function apiRequestTotals(ctx: TenantContext): Promise<{ total: number; refused: number }> {
  requireAdmin(ctx);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const l = t.apiRequestLog, k = t.apiKeys;
    const [r] = await tx.select({
      total: sql<number>`count(*)::int`,
      refused: sql<number>`(count(*) filter (where ${l.status} not between 200 and 299))::int`,
    }).from(l).innerJoin(k, and(eq(k.orgId, l.orgId), eq(k.id, l.keyId))).where(eq(l.orgId, ctx.orgId));
    return { total: r?.total ?? 0, refused: r?.refused ?? 0 };
  }, { read: true });
}

const API_LOG_CSV_BATCH = 1000;
/**
 * The Logs tab's "Export CSV" (B141): every request the log still keeps (30 days, drizzle/0133), not only the 200 the
 * screen shows, newest first. Same reader and same rule as the screen: an Admin with every entity. The export is audited
 * with its row count and SHA-256, as the audit-log export is.
 */
export async function apiLogCsv(ctx: TenantContext) {
  requireAdmin(ctx);
  const entries = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const l = t.apiRequestLog, k = t.apiKeys;
    const out: ApiLogRow[] = [];
    // paged by id (a sequence, so newest last written = largest id); ties in time keep the screen's order
    for (let before: number | null = null; ;) {
      const rows = await tx.select({ l, name: k.name, prefix: k.prefix, last4: k.last4 }).from(l)
        .innerJoin(k, and(eq(k.orgId, l.orgId), eq(k.id, l.keyId)))
        .where(and(eq(l.orgId, ctx.orgId), ...(before !== null ? [lt(l.id, before)] : []))).orderBy(desc(l.id)).limit(API_LOG_CSV_BATCH);
      for (const { l: r, name, prefix, last4 } of rows) out.push({ id: r.id, at: r.at.toISOString(), keyName: name, key: `${prefix}…${last4}`, method: r.method, path: r.path, status: r.status, durationMs: r.durationMs });
      if (rows.length < API_LOG_CSV_BATCH) return out;
      before = rows.at(-1)!.l.id;
    }
  }, { read: true });
  const body = apiLogCsvRows(entries).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "api_log_exported", "organization", ctx.orgId, `API request log CSV: ${entries.length} request(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", counts: { rows: entries.length }, sha256: digest }));
  return { body, sha256: digest, rows: entries.length, fileName: `clearline-api-requests-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
