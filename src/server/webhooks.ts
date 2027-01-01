import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { checkEndpoint, ENDPOINT_REFUSAL, nextAttemptAt, signedDelivery, SYNC_OUTCOMES, webhookBody, WEBHOOK_EVENTS, WEBHOOK_SIGNATURE_HEADER, type WebhookEvent } from "@/lib/clearline/api-v1/webhooks";
import { webhookTriesCsvRows, type WebhookTryEntry } from "@/lib/clearline/api-v1/webhook-events";
import { draftCell } from "@/lib/clearline/exports/journal-drafts";
import { SafeHttpError, safePost } from "@/lib/clearline/provider-api/safe-http";
import { managesApiKeys } from "./api-keys";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { cipherFor } from "./crypto/org-keys";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { RequestRefused } from "./errors";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M5 part 4 (brief §8, mockup 07-developers): webhooks Clearline sends. An Admin with access to every entity adds an
 * endpoint; its signing secret is shown once and stored sealed with the organisation's own key. A reconciliation run
 * queues its events in its own transaction, so a run that fails tells nobody. The minute worker sends them, signs every
 * try again, and writes each try into the retry log. Every write goes through the functions of drizzle/0119.
 */
const requireAdmin = (ctx: TenantContext) => { if (!managesApiKeys(ctx)) throw new AccessDenied(403, "Only an Admin with access to every entity manages webhooks."); };
const inOrg = <T>(ctx: TenantContext, run: (tx: Tx) => Promise<T>, read = false) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, run, read ? { read: true } : undefined);

export const CreateWebhook = z.object({
  url: z.string().transform((raw, c) => { const r = checkEndpoint(raw); if (r.ok) return r.url; c.addIssue({ code: "custom", message: ENDPOINT_REFUSAL[r.reason] }); return z.NEVER; }),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, "Choose at least one event.").refine((s) => new Set(s).size === s.length, "Each event once."),
}).strict();

export async function createWebhook(ctx: TenantContext, input: unknown, idempotencyKey: string) {
  requireAdmin(ctx);
  const i = CreateWebhook.parse(input), idem = IdempotencyKey.parse(idempotencyKey);
  return inOrg(ctx, async (tx) => {
    let secret: string | null = null; // in the first answer only: never in the saved one, the audit log or a log line
    const r = await idempotent(tx, ctx, idem, { op: "webhook_create", ...i }, async () => {
      const cipher = await cipherFor(tx, ctx.orgId, "write");
      if (!cipher) throw new RequestRefused(409, "ENCRYPTION_OFF", "Webhooks need field encryption, which is not set up on this server. Nothing was saved.");
      const id = randomUUID(), made = `whsec_${randomBytes(24).toString("hex")}`;
      const events = sql.join(i.events.map((x) => sql`${x}`), sql`, `);
      const q = await tx.execute(sql`select app_add_webhook_endpoint(${id}::uuid, ${i.url}, array[${events}]::text[], ${cipher.seal("webhook_endpoints", "secret_enc", id, made)}) as ok`);
      if ((q.rows[0] as { ok: boolean }).ok !== true) throw new RequestRefused(409, "WEBHOOK_LIMIT", "This address is already in the list, or there are 10 endpoints already. Remove one first.");
      await serverAudit(tx, ctx, "webhook_added", "webhook_endpoint", id, `Webhook endpoint on ${new URL(i.url).hostname} added`, { endpointId: id, events: i.events });
      secret = made;
      return { status: 201, body: { id, url: i.url, events: i.events } };
    });
    return { ...r, body: { ...r.body, secret: secret as string | null } };
  });
}

export async function removeWebhook(ctx: TenantContext, input: unknown, idempotencyKey: string) {
  requireAdmin(ctx);
  const { endpointId } = z.object({ endpointId: z.string().uuid() }).strict().parse(input), idem = IdempotencyKey.parse(idempotencyKey);
  return inOrg(ctx, (tx) => idempotent(tx, ctx, idem, { op: "webhook_remove", endpointId }, async () => {
    const r = await tx.execute(sql`select app_remove_webhook_endpoint(${endpointId}::uuid) as ok`);
    if ((r.rows[0] as { ok: boolean }).ok !== true) throw new AccessDenied(404, "Not found.");
    await serverAudit(tx, ctx, "webhook_removed", "webhook_endpoint", endpointId, "An Admin removed a webhook endpoint; nothing more is sent to it", { endpointId });
    return { status: 200, body: { id: endpointId, removed: true } };
  }));
}

export interface WebhookEndpointRow { id: string; url: string; events: string[]; createdAt: string; createdBy: string; tries24h: number; ok24h: number }
export interface WebhookTryRow { id: string; at: string; event: string; url: string; status: number | null; error: string | null; ms: number; attempt: number; state: string; nextAt: string | null }

/** The screen lists the newest WEBHOOK_TRIES_SHOWN tries; B381: `triesTotal` counts every try the retry log holds. */
export const WEBHOOK_TRIES_SHOWN = 50;
/** The endpoints in use with their last 24 hours, and the 50 newest tries (a removed endpoint's tries stay in the log). */
export async function webhooksView(ctx: TenantContext, now = Date.now()): Promise<{ endpoints: WebhookEndpointRow[]; tries: WebhookTryRow[]; triesTotal: number; waiting: number }> {
  requireAdmin(ctx);
  return inOrg(ctx, async (tx) => {
    const e = t.webhookEndpoints, d = t.webhookDeliveries, a = t.webhookAttempts, ofDelivery = and(eq(d.orgId, a.orgId), eq(d.id, a.deliveryId));
    const list = await tx.select({ e, by: t.users.name }).from(e).innerJoin(t.users, eq(t.users.id, e.createdBy)).where(and(eq(e.orgId, ctx.orgId), isNull(e.removedAt))).orderBy(e.createdAt);
    const stats = new Map((await tx.select({ id: d.endpointId, n: sql<number>`count(*)::int`, ok: sql<number>`(count(*) filter (where ${a.httpStatus} between 200 and 299))::int` }).from(a).innerJoin(d, ofDelivery)
      .where(and(eq(a.orgId, ctx.orgId), gte(a.at, new Date(now - 86_400_000)))).groupBy(d.endpointId)).map((s) => [s.id, s]));
    const tries = await tx.select({ a, d, url: e.url }).from(a).innerJoin(d, ofDelivery).innerJoin(e, and(eq(e.orgId, d.orgId), eq(e.id, d.endpointId))).where(eq(a.orgId, ctx.orgId)).orderBy(desc(a.at), desc(a.attempt), desc(a.deliveryId)).limit(WEBHOOK_TRIES_SHOWN);
    // B381: the full count is read only when the list is full (same join, so a try is counted as it would be listed)
    const triesTotal = tries.length < WEBHOOK_TRIES_SHOWN ? tries.length
      : (await tx.select({ n: sql<number>`count(*)::int` }).from(a).innerJoin(d, ofDelivery).innerJoin(e, and(eq(e.orgId, d.orgId), eq(e.id, d.endpointId))).where(eq(a.orgId, ctx.orgId)))[0].n;
    const [w] = await tx.select({ n: sql<number>`count(*)::int` }).from(d).where(and(eq(d.orgId, ctx.orgId), eq(d.state, "waiting")));
    return {
      endpoints: list.map(({ e: x, by }) => ({ id: x.id, url: x.url, events: x.events, createdAt: x.createdAt.toISOString(), createdBy: by, tries24h: stats.get(x.id)?.n ?? 0, ok24h: stats.get(x.id)?.ok ?? 0 })),
      tries: tries.map((x) => ({ id: `${x.a.deliveryId}:${x.a.attempt}`, at: x.a.at.toISOString(), event: x.d.eventType, url: x.url, status: x.a.httpStatus, error: x.a.error, ms: x.a.durationMs, attempt: x.a.attempt,
        state: x.d.state, nextAt: x.a.attempt === x.d.attempts ? x.d.nextAttemptAt?.toISOString() ?? null : null })),
      triesTotal,
      waiting: w.n,
    };
  }, true);
}

const TRIES_CSV_BATCH = 1000;
/**
 * Developers > Recent deliveries "Export CSV" (B143): every try the retry log holds, not only the newest 50 the screen
 * shows, newest first (time, then attempt, then delivery id, so pages never skip a tie). Same reader and same rule as the
 * screen: an Admin with every entity; RLS still applies. Audited with its row count and SHA-256, as the API log export is.
 */
export async function webhookTriesCsv(ctx: TenantContext) {
  requireAdmin(ctx);
  const entries = await inOrg(ctx, async (tx) => {
    const e = t.webhookEndpoints, d = t.webhookDeliveries, a = t.webhookAttempts;
    const out: WebhookTryEntry[] = [];
    // the cursor keeps the database's own time text: a JS Date drops the microseconds, and the page would then skip ties
    for (let after: { at: string; attempt: number; id: string } | null = null; ;) {
      const page: { a: typeof a.$inferSelect; d: typeof d.$inferSelect; url: string; exact: string }[] = await tx.select({ a, d, url: e.url, exact: sql<string>`${a.at}::text` }).from(a).innerJoin(d, and(eq(d.orgId, a.orgId), eq(d.id, a.deliveryId))).innerJoin(e, and(eq(e.orgId, d.orgId), eq(e.id, d.endpointId)))
        .where(and(eq(a.orgId, ctx.orgId), ...(after ? [sql`(${a.at}, ${a.attempt}, ${a.deliveryId}) < (${after.at}::timestamptz, ${after.attempt}, ${after.id}::uuid)`] : [])))
        .orderBy(desc(a.at), desc(a.attempt), desc(a.deliveryId)).limit(TRIES_CSV_BATCH);
      for (const x of page) out.push({ at: x.a.at.toISOString(), event: x.d.eventType, endpointId: x.d.endpointId, url: x.url, deliveryId: x.a.deliveryId, attempt: x.a.attempt, status: x.a.httpStatus, error: x.a.error, ms: x.a.durationMs,
        state: x.d.state, nextAt: x.a.attempt === x.d.attempts ? x.d.nextAttemptAt?.toISOString() ?? null : null });
      if (page.length < TRIES_CSV_BATCH) return out;
      const last = page.at(-1)!;
      after = { at: last.exact, attempt: last.a.attempt, id: last.a.deliveryId };
    }
  }, true);
  const body = webhookTriesCsvRows(entries).map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
  const digest = createHash("sha256").update(body).digest("hex");
  await inOrg(ctx, (tx) => serverAudit(tx, ctx, "webhook_log_exported", "organization", ctx.orgId, `Webhook deliveries CSV: ${entries.length} tr${entries.length === 1 ? "y" : "ies"} (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", counts: { rows: entries.length }, sha256: digest }));
  return { body, sha256: digest, rows: entries.length, fileName: `clearline-webhook-deliveries-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

export interface QueuedEvent { type: WebhookEvent; record: string; entity: string | null; status: string }
/** Queue events inside the caller's transaction. `events` is asked only for the types some endpoint listens to. */
export async function queueWebhooks(tx: Tx, events: (wants: (type: WebhookEvent) => boolean) => Promise<QueuedEvent[]> | QueuedEvent[]): Promise<number> {
  const listened = new Set(((await tx.execute(sql`select app_webhook_events() as e`)).rows[0] as { e: string[] }).e);
  if (!listened.size) return 0;
  const list = (await events((x) => listened.has(x))).filter((x) => listened.has(x.type));
  let n = 0;
  for (let i = 0; i < list.length; i += 1000) n += Number(((await tx.execute(sql`select app_queue_webhooks(${JSON.stringify(list.slice(i, i + 1000))}::jsonb) as n`)).rows[0] as { n: number }).n);
  return n;
}

/**
 * v4 M6 (B125): `sync.completed`, queued in the same transaction that writes the outcome of a write into the accounting
 * system: a posting (posted, partly posted, failed, refused), a draft journal (drafted, failed) or a reversal (reversed).
 * The body carries the log row's id and that status only; nothing is sent while Xero posting is off (CLEARLINE_XERO_POSTING),
 * because then nothing is written to Xero at all.
 */
export type SyncOutcome = (typeof SYNC_OUTCOMES)[number];
export const queueSyncCompleted = (tx: Tx, record: string, entity: string | null, status: SyncOutcome) =>
  queueWebhooks(tx, (wants) => (wants("sync.completed") ? [{ type: "sync.completed", record, entity, status }] : []));

export const WEBHOOK_PASS_MS = 9_000, WEBHOOK_TIMEOUT_MS = 5_000;
const BATCH = 20;
export interface WebhookPass { sent: number; failed: number; organisations: number; stoppedForTime: boolean }
export interface WebhookPassOptions { clock?: () => number; deadline?: number; /** Tests only: what sends the request. */ post?: typeof safePost }

/** One worker pass: every organisation with something due, as one of its Admins, until nothing is due or time is short. */
export async function sendDueWebhooks(queue: Pick<NodePgDatabase<Record<string, never>>, "execute">, o: WebhookPassOptions = {}): Promise<WebhookPass> {
  const clock = o.clock ?? Date.now, deadline = o.deadline ?? clock() + WEBHOOK_PASS_MS;
  const out: WebhookPass = { sent: 0, failed: 0, organisations: 0, stoppedForTime: false };
  const due = (await queue.execute(sql`select org_id, acting_user from webhooks_due(${new Date(clock())}, 20)`)).rows as { org_id: string; acting_user: string | null }[];
  for (const d of due) {
    if (!d.acting_user) continue; // no Admin with every entity: the events wait for one
    const p = (await queue.execute(sql`select * from jobs_requester_principal(${d.org_id}::uuid, ${d.acting_user})`)).rows[0] as { slug: string; user_id: string; name: string; email: string } | undefined;
    if (!p) continue;
    let ctx: TenantContext;
    try { ctx = await resolveTenant({ userId: p.user_id, name: p.name, email: p.email }, p.slug); } catch { continue; }
    out.organisations++;
    for (;;) {
      if (deadline - clock() < WEBHOOK_TIMEOUT_MS + 500) { out.stoppedForTime = true; return out; }
      const n = await sendBatch(ctx, clock, out, o.post ?? safePost);
      if (n < BATCH) break;
    }
  }
  return out;
}

async function sendBatch(ctx: TenantContext, clock: () => number, out: WebhookPass, post: typeof safePost): Promise<number> {
  const work = await inOrg(ctx, async (tx) => {
    const taken = (await tx.execute(sql`select id from app_take_webhooks(${new Date(clock())}, ${BATCH})`)).rows as { id: string }[];
    if (!taken.length) return [];
    const rows = await tx.select({ d: t.webhookDeliveries, url: t.webhookEndpoints.url, secretEnc: t.webhookEndpoints.secretEnc }).from(t.webhookDeliveries)
      .innerJoin(t.webhookEndpoints, and(eq(t.webhookEndpoints.orgId, t.webhookDeliveries.orgId), eq(t.webhookEndpoints.id, t.webhookDeliveries.endpointId)))
      .where(and(eq(t.webhookDeliveries.orgId, ctx.orgId), inArray(t.webhookDeliveries.id, taken.map((x) => x.id))));
    const cipher = await cipherFor(tx, ctx.orgId, "read");
    return rows.map((r) => ({ ...r, secret: () => { if (!cipher) throw new SafeHttpError("network_error"); return cipher.open("webhook_endpoints", "secret_enc", r.d.endpointId, r.secretEnc); } }));
  });
  await Promise.all(work.map(async ({ d, url, secret }) => {
    const at = clock(), attempt = d.attempts + 1;
    let status: number | null = null, error: string | null = null;
    try {
      const { raw, signature } = signedDelivery(webhookBody({ id: d.eventId, type: d.eventType as WebhookEvent, at: d.eventAt, recordId: d.recordId, entityId: d.entityId, status: d.recordStatus }), secret(), Math.floor(at / 1000));
      status = (await post({ url, headers: { [WEBHOOK_SIGNATURE_HEADER]: signature }, body: raw }, { allowedHosts: [new URL(url).hostname], timeoutMs: WEBHOOK_TIMEOUT_MS })).status;
    } catch (e) { error = e instanceof SafeHttpError ? e.code : "signing_failed"; }
    const ok = status !== null && status >= 200 && status < 300;
    out[ok ? "sent" : "failed"]++;
    await inOrg(ctx, (tx) => tx.execute(sql`select app_record_webhook_attempt(${d.id}::uuid, ${attempt}::int, ${new Date(at)}, ${status}::int, ${error}, ${Math.max(0, Math.round(clock() - at))}::int, ${ok ? null : nextAttemptAt(attempt, new Date(at))}::timestamptz)`));
  }));
  return work.length;
}
