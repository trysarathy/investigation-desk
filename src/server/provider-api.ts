import "server-only";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CONNECTORS, CONNECTOR_IDS, PullConfig, PullError, pullRecords, recordsFile, stringifyExact, resolveSecret, validRange, verifyWebhook, API_KEY_REF_RE, WEBHOOK_SECRET_REF_RE,
  type ConnectorId, type PullCredential, type PullDeps, type PullRange, type PullResult,
} from "@/lib/clearline/provider-api";
import { parseJson, type JsonValue } from "@/lib/clearline/ingest/json";
import { credentialsContext, openSecret, sealSecret, webhookPayloadContext, webhookKeyContext, SecretBoxError } from "./crypto/secret-box";
import { kmsFromEnv } from "./crypto/kms";
import type { Tx } from "./db/client";
import { database } from "./db/client";
import * as t from "./db/schema";
import { can, type Permission } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { AccessDenied, assertRuntimeRole, inEntityScope, requireEntity, type TenantContext, withTenant } from "./tenant";
import { RequestRefused } from "./errors";
import { dataModeOf } from "./mapping-templates";
import { createUpload, setUploadMapping, validateUpload, type UploadSummary } from "./uploads";
import type { UploadStorage } from "./storage";

/**
 * v1 phase 2.2: the provider API adapter. A merchant Admin connects the merchant's OWN provider's REST API (the API key
 * stays a server secret, named by reference); Finance or Payment Operations pull from it. A pull is the same flow as
 * a file a person uploads, like the ledger pull (src/server/ledger.ts): the records become a JSON upload (stored,
 * hashed, retained), mapped with the connection's mapping template (its current VERSION, recorded on the pull, the
 * upload and every row normalised from it) and validated. A person then confirms the upload and it is normalised into
 * the same provider-record tables the matching rules read. Nothing here changes a matching rule or confirms anything.
 *
 * A provider webhook is a signal, never data: once its signature, timestamp and event id are checked, the event is
 * recorded (once per event id) as "a pull is due", and the next pull picks the change up from the API itself. A
 * delivery's body is never stored, logged or trusted as a record.
 *
 * Off unless CLEARLINE_PROVIDER_API=1. Audit rows carry ids and counts only.
 */

export const PROVIDER_API_FLAG = "CLEARLINE_PROVIDER_API";
export const providerApiEnabled = (env: Readonly<Record<string, string | undefined>> = process.env) => env[PROVIDER_API_FLAG] === "1";
/** A pull left running this long (a process that died mid-pull) no longer blocks the next one. */
export const STALE_PULL_MINUTES = 15;

function require(ctx: TenantContext, p: Permission) {
  if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
}
const tenantTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);
const tenantRead = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, { read: true });
const off = () => new RequestRefused(409, "PROVIDER_API_OFF", `Reading from a provider's API is off (${PROVIDER_API_FLAG} is not set). Upload the provider's export instead.`);
const ConnectionId = z.uuid();
const dbCode = (e: unknown) => (e as { code?: string; cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;

async function requireLive(tx: Tx, orgId: string) {
  if ((await dataModeOf(tx, orgId)).dataMode !== "live") throw new RequestRefused(409, "SAMPLE_ORGANISATION", "This organisation holds sample data; connect a provider API to your live organisation.");
}

// ---------------------------------------------------------------------------------------------
// Connections (merchant Admin)
// ---------------------------------------------------------------------------------------------

export const ConnectionInput = z.object({
  entityId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  fileType: z.enum(["provider_export", "settlement_report", "settlement_payments"]),
  /** The mapping template (by name) every pull applies, in its current version at the time of the pull. */
  templateName: z.string().trim().min(1).max(120),
  config: z.unknown(),
  apiKeyRef: z.string().regex(API_KEY_REF_RE, "The API key is named by a server secret CLEARLINE_PROVIDER_KEY_<NAME>, never entered here."),
  webhookSecretRef: z.string().regex(WEBHOOK_SECRET_REF_RE, "The webhook secret is named by a server secret CLEARLINE_PROVIDER_WEBHOOK_<NAME>.").optional(),
}).strict();

/**
 * feat/bvnk: connect a NAMED connector (BVNK first). The Admin enters the connector's settings (BVNK: environment and
 * wallet ID) and its credentials (BVNK: Hawk Auth ID + Key, and the webhook's public key). The credentials are stored
 * only encrypted under the KMS master key (CLEARLINE_KMS_KEYS) and are never returned, logged or audited.
 */
export const ConnectorConnectionInput = z.object({
  connector: z.enum(CONNECTOR_IDS as [ConnectorId, ...ConnectorId[]]),
  entityId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  settings: z.unknown(),
  credentials: z.unknown(),
}).strict();

export interface ConnectionView {
  id: string; entityId: string; name: string; fileType: string; templateName: string; status: string; config: unknown;
  connector: string; apiKeyRef: string | null; webhookSecretRef: string | null;
  /** feat/bvnk: a named connector's stored credentials (whether set, when, whether a webhook key is among them; never a value). */
  credentials: { set: boolean; setAt: string | null; webhookSecretSet: boolean } | null;
  /** Whether the server holds the named secrets now (never their values). */
  apiKeyConfigured: boolean; webhookSecretConfigured: boolean | null;
  pendingWebhookEvents: number; createdBy: string; createdAt: string; disabledAt: string | null;
}
type CredRow = { setAt: Date; webhookSecretSet: boolean } | undefined;
const connectionView = (r: typeof t.providerApiConnections.$inferSelect, pending: number, cred?: CredRow): ConnectionView => ({
  id: r.id, entityId: r.entityId, name: r.name, fileType: r.fileType, templateName: r.templateName, status: r.status, config: r.config,
  connector: r.connector, apiKeyRef: r.apiKeyRef, webhookSecretRef: r.webhookSecretRef,
  credentials: r.connector === "generic" ? null : { set: !!cred, setAt: cred?.setAt.toISOString() ?? null, webhookSecretSet: cred?.webhookSecretSet ?? false },
  apiKeyConfigured: r.connector === "generic" ? resolveSecret("api_key", r.apiKeyRef) !== null : !!cred,
  webhookSecretConfigured: r.connector !== "generic" ? (cred ? cred.webhookSecretSet : null) : r.webhookSecretRef ? resolveSecret("webhook_secret", r.webhookSecretRef) !== null : null,
  pendingWebhookEvents: pending, createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), disabledAt: r.disabledAt?.toISOString() ?? null,
});

async function latestTemplate(tx: Tx, orgId: string, fileType: string, name: string) {
  const [tpl] = await tx.select().from(t.mappingTemplates).where(and(eq(t.mappingTemplates.orgId, orgId), eq(t.mappingTemplates.fileType, fileType), eq(t.mappingTemplates.name, name)))
    .orderBy(desc(t.mappingTemplates.version)).limit(1);
  if (!tpl) return undefined;
  const ok = (await tx.execute(sql`select mapping_template_usable(${orgId}, ${tpl.id}) as ok`)).rows[0]?.ok === true;
  return ok ? tpl : undefined;
}

/** Connect the merchant's own provider's API for one entity. The configuration is checked (https, allowlist, paging). */
export async function createProviderConnection(ctx: TenantContext, input: z.input<typeof ConnectionInput> | z.input<typeof ConnectorConnectionInput>, idempotencyKey: string) {
  require(ctx, "manage_provider_api");
  if (!providerApiEnabled()) throw off();
  if (input && typeof input === "object" && "connector" in input) return createConnectorConnection(ctx, input as z.input<typeof ConnectorConnectionInput>, idempotencyKey);
  const key = IdempotencyKey.parse(idempotencyKey);
  const v = ConnectionInput.parse(input);
  requireEntity(ctx, v.entityId);
  const parsed = PullConfig.safeParse(v.config);
  if (!parsed.success) throw new RequestRefused(422, "CONNECTION_CONFIG_INVALID", parsed.error.issues.map((i) => i.message).join(" "));
  const config = parsed.data;
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "provider_connection_create", ...v, config }, async () => {
    await requireLive(tx, ctx.orgId);
    const [org] = await tx.select({ providerOrgId: t.organizations.providerOrgId }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId));
    if (!org?.providerOrgId) throw new RequestRefused(409, "NO_PROVIDER", "This merchant has no payment provider to connect.");
    const [ent] = await tx.select({ id: t.merchantEntities.id }).from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, v.entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    if (!(await latestTemplate(tx, ctx.orgId, v.fileType, v.templateName))) {
      throw new RequestRefused(409, "NO_MAPPING_TEMPLATE", "Save a mapping template with this name for this file type first (Finance or Payment Operations).");
    }
    const [dup] = await tx.select({ id: t.providerApiConnections.id }).from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.name, v.name)));
    if (dup) throw new RequestRefused(409, "CONNECTION_NAME_TAKEN", "A provider API connection with this name already exists.");
    const [row] = await tx.insert(t.providerApiConnections).values({
      orgId: ctx.orgId, entityId: v.entityId, providerOrgId: org.providerOrgId, name: v.name, fileType: v.fileType, templateName: v.templateName, config,
      apiKeyRef: v.apiKeyRef, webhookSecretRef: v.webhookSecretRef ?? null, createdBy: ctx.userId,
    }).returning();
    await serverAudit(tx, ctx, "provider_connection_created", "provider_api_connection", row.id, `Provider API connection created for ${v.entityId} (${v.fileType}; ${config.allowedHosts.length} allowed host(s); webhook ${v.webhookSecretRef ? "on" : "off"})`,
      { connectionId: row.id, entityId: v.entityId, fileType: v.fileType, allowedHosts: config.allowedHosts.length, webhook: !!v.webhookSecretRef });
    return { status: 201, body: connectionView(row, 0) };
  }));
}

const credentialsRefused = (issues: string) => new RequestRefused(422, "CREDENTIALS_INVALID", `The credentials are incomplete or malformed: ${issues}`);
const needKms = () => new RequestRefused(409, "CREDENTIALS_NEED_KMS", "This server has no encryption key for provider credentials (CLEARLINE_KMS_KEYS). They are never stored unencrypted; nothing was saved.");

async function storeCredentials(tx: Tx, ctx: TenantContext, connectionId: string, entityId: string, credentials: Record<string, unknown>) {
  // the API credentials and the webhook key are sealed separately: a webhook delivery opens only the webhook key
  const { webhookSecret, ...api } = credentials;
  const { kekId, sealed } = await sealSecret(JSON.stringify(api), credentialsContext(ctx.orgId, connectionId));
  const hook = typeof webhookSecret === "string" ? await sealSecret(webhookSecret, webhookKeyContext(ctx.orgId, connectionId)) : null;
  if (hook && hook.kekId !== kekId) throw new SecretBoxError("The active KMS key changed while the credentials were being sealed; try again.");
  const values = { kekId, sealed, webhookSecretSet: hook !== null, webhookSealed: hook?.sealed ?? null, setBy: ctx.userId, setAt: new Date() };
  await tx.insert(t.providerApiCredentials).values({ orgId: ctx.orgId, connectionId, entityId, ...values })
    .onConflictDoUpdate({ target: [t.providerApiCredentials.orgId, t.providerApiCredentials.connectionId], set: values });
  return values.webhookSecretSet;
}

/** feat/bvnk: connect a named connector for one entity, with its credentials (stored encrypted). Admin only. */
async function createConnectorConnection(ctx: TenantContext, input: z.input<typeof ConnectorConnectionInput>, idempotencyKey: string) {
  const key = IdempotencyKey.parse(idempotencyKey);
  const v = ConnectorConnectionInput.parse(input);
  requireEntity(ctx, v.entityId);
  const conn = CONNECTORS[v.connector];
  const settings = conn.settings.safeParse(v.settings);
  if (!settings.success) throw new RequestRefused(422, "CONNECTION_CONFIG_INVALID", settings.error.issues.map((i) => i.message).join(" "));
  const creds = conn.credentials.safeParse(v.credentials);
  if (!creds.success) throw credentialsRefused(creds.error.issues.map((i) => i.path.join(".") || "credentials").join(", "));
  if (!kmsFromEnv()) throw needKms();
  // the configuration the pull reads is derived from the settings (checked here: https, allowlist, paging)
  PullConfig.parse(conn.pullConfig(settings.data));
  const config = { connector: v.connector, settings: settings.data };
  // the idempotency fingerprint never includes a credential
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "provider_connector_create", connector: v.connector, entityId: v.entityId, name: v.name, config }, async () => {
    await requireLive(tx, ctx.orgId);
    const [org] = await tx.select({ providerOrgId: t.organizations.providerOrgId }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId));
    if (!org?.providerOrgId) throw new RequestRefused(409, "NO_PROVIDER", "This merchant has no payment provider to connect.");
    const [ent] = await tx.select({ id: t.merchantEntities.id }).from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, v.entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    if (!(await latestTemplate(tx, ctx.orgId, "provider_export", conn.templateName))) {
      throw new RequestRefused(409, "NO_MAPPING_TEMPLATE", `Finance or Payment Operations saves the "${conn.templateName}" mapping first (Settings → ${conn.label}).`);
    }
    const [dup] = await tx.select({ id: t.providerApiConnections.id }).from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.name, v.name)));
    if (dup) throw new RequestRefused(409, "CONNECTION_NAME_TAKEN", "A provider API connection with this name already exists.");
    const [row] = await tx.insert(t.providerApiConnections).values({
      orgId: ctx.orgId, entityId: v.entityId, providerOrgId: org.providerOrgId, name: v.name, fileType: "provider_export", templateName: conn.templateName, config,
      apiKeyRef: null, webhookSecretRef: null, connector: v.connector, createdBy: ctx.userId,
    }).returning();
    const hook = await storeCredentials(tx, ctx, row.id, v.entityId, creds.data);
    await serverAudit(tx, ctx, "provider_connection_created", "provider_api_connection", row.id, `${conn.label} connection created for ${v.entityId} (credentials stored encrypted; webhook ${hook ? "on" : "off"})`,
      { connectionId: row.id, entityId: v.entityId, connector: v.connector, webhook: hook });
    const [cred] = await tx.select({ setAt: t.providerApiCredentials.setAt, webhookSecretSet: t.providerApiCredentials.webhookSecretSet }).from(t.providerApiCredentials)
      .where(and(eq(t.providerApiCredentials.orgId, ctx.orgId), eq(t.providerApiCredentials.connectionId, row.id)));
    return { status: 201, body: connectionView(row, 0, cred) };
  }));
}

/** feat/bvnk: replace a named connector's credentials (rotation). Admin only; the previous value is overwritten. */
export async function setProviderCredentials(ctx: TenantContext, connectionId: string, credentials: unknown, idempotencyKey: string) {
  require(ctx, "manage_provider_api");
  if (!providerApiEnabled()) throw off();
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!ConnectionId.safeParse(connectionId).success) throw new AccessDenied(404, "Not found.");
  if (!kmsFromEnv()) throw needKms();
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "provider_credentials_set", connectionId }, async () => {
    const [c] = await tx.select().from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.id, connectionId)));
    if (!c) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, c.entityId);
    if (c.connector === "generic") throw new RequestRefused(409, "NOT_A_CONNECTOR", "This connection reads its keys from server secrets; it stores no credentials.");
    if (c.status !== "active") throw new RequestRefused(409, "CONNECTION_DISABLED", "This provider API connection is disabled.");
    const creds = CONNECTORS[c.connector as ConnectorId].credentials.safeParse(credentials);
    if (!creds.success) throw credentialsRefused(creds.error.issues.map((i) => i.path.join(".") || "credentials").join(", "));
    const hook = await storeCredentials(tx, ctx, connectionId, c.entityId, creds.data);
    await serverAudit(tx, ctx, "provider_credentials_set", "provider_api_connection", connectionId, `Provider credentials replaced (stored encrypted; webhook ${hook ? "on" : "off"})`, { connectionId, webhook: hook });
    return { status: 200, body: { connectionId, credentialsSet: true, webhookSecretSet: hook } };
  }));
}

/** Disable a connection (once; it is never re-enabled: a change is a new connection). */
export async function disableProviderConnection(ctx: TenantContext, connectionId: string, idempotencyKey: string) {
  require(ctx, "manage_provider_api");
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!ConnectionId.safeParse(connectionId).success) throw new AccessDenied(404, "Not found.");
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "provider_connection_disable", connectionId }, async () => {
    const [c] = await tx.select().from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.id, connectionId))).for("update");
    if (!c) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, c.entityId);
    if (c.status !== "active") throw new RequestRefused(409, "CONNECTION_DISABLED", "This connection is already disabled.");
    const [row] = await tx.update(t.providerApiConnections).set({ status: "disabled", disabledBy: ctx.userId, disabledAt: new Date() })
      .where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.id, connectionId))).returning();
    await serverAudit(tx, ctx, "provider_connection_disabled", "provider_api_connection", connectionId, "Provider API connection disabled", { connectionId });
    return { status: 200, body: connectionView(row, 0) };
  }));
}

/** The merchant's connections in the member's entity scope, with their pending webhook events. */
export async function listProviderConnections(ctx: TenantContext) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const rows = (await tx.select().from(t.providerApiConnections).where(eq(t.providerApiConnections.orgId, ctx.orgId)).orderBy(t.providerApiConnections.name)).filter((c) => inEntityScope(ctx, c.entityId));
    const pending = rows.length ? await tx.select({ id: t.providerWebhookEvents.connectionId, n: sql<number>`count(*)::int` }).from(t.providerWebhookEvents)
      .where(and(eq(t.providerWebhookEvents.orgId, ctx.orgId), isNull(t.providerWebhookEvents.pullId), inArray(t.providerWebhookEvents.connectionId, rows.map((r) => r.id))))
      .groupBy(t.providerWebhookEvents.connectionId) : [];
    const creds = rows.some((r) => r.connector !== "generic") ? await tx.select({ id: t.providerApiCredentials.connectionId, setAt: t.providerApiCredentials.setAt, webhookSecretSet: t.providerApiCredentials.webhookSecretSet })
      .from(t.providerApiCredentials).where(eq(t.providerApiCredentials.orgId, ctx.orgId)) : [];
    return { enabled: providerApiEnabled(), kmsConfigured: kmsFromEnv() !== null, connections: rows.map((r) => connectionView(r, pending.find((p) => p.id === r.id)?.n ?? 0, creds.find((c) => c.id === r.id))) };
  });
}

// ---------------------------------------------------------------------------------------------
// Pulls (Finance or Payment Operations)
// ---------------------------------------------------------------------------------------------

export interface PullView {
  id: string; connectionId: string; entityId: string; status: string; templateId: string; templateVersion: number; pages: number; records: number;
  requests: number; retries: number; eventsConsumed: number; uploadId: string | null; errorCode: string | null; startedBy: string; startedAt: string; finishedAt: string | null;
  /** feat/bvnk: the date range asked for, and the error in words (the sync log shows both). */
  rangeFrom: string | null; rangeTo: string | null; errorMessage: string | null;
  /** Records left out because they are not money into the merchant; webhook events that no longer open. */
  skippedRecords: number; unreadableEvents: number;
}
const pullView = (p: typeof t.providerPulls.$inferSelect): PullView => ({
  id: p.id, connectionId: p.connectionId, entityId: p.entityId, status: p.status, templateId: p.templateId, templateVersion: p.templateVersion, pages: p.pages, records: p.records,
  requests: p.requests, retries: p.retries, eventsConsumed: p.eventsConsumed, uploadId: p.uploadId, errorCode: p.errorCode, startedBy: p.startedBy,
  startedAt: p.startedAt.toISOString(), finishedAt: p.finishedAt?.toISOString() ?? null,
  rangeFrom: p.rangeFrom ?? null, rangeTo: p.rangeTo ?? null, errorMessage: p.errorCode ? pullMessage(p.errorCode) : null,
  skippedRecords: p.skippedRecords, unreadableEvents: p.unreadableEvents,
});

export interface ProviderPullDeps {
  pull?: PullDeps;
  /** Tests only: the host a named connector's pull calls (a local stand-in) instead of the provider's own. */
  connectorHost?: string;
  env?: Readonly<Record<string, string | undefined>>;
  storage?: UploadStorage;
  now?: () => Date;
}

type Finish = { status: "succeeded" | "unchanged" | "failed"; errorCode?: string; result?: PullResult; uploadId?: string | null; recordCount?: number;
  /** feat/bvnk: a named connector answers exactly the webhook events whose transactions this pull processed. */
  eventIds?: string[];
  /** feat/bvnk: records left out (not money into the merchant) and webhook events that no longer open. */
  skipped?: number; unreadable?: number };

async function finishPull(ctx: TenantContext, pullId: string, connectionId: string, f: Finish) {
  return tenantTx(ctx, async (tx) => {
    let consumed = 0;
    if (f.status !== "failed" && (f.eventIds === undefined || f.eventIds.length)) {
      // every webhook event pending now is answered by this pull (attached once; never processed twice)
      const ev = await tx.update(t.providerWebhookEvents).set({ pullId })
        .where(and(eq(t.providerWebhookEvents.orgId, ctx.orgId), eq(t.providerWebhookEvents.connectionId, connectionId), isNull(t.providerWebhookEvents.pullId),
          ...(f.eventIds ? [inArray(t.providerWebhookEvents.eventId, f.eventIds)] : []))).returning({ e: t.providerWebhookEvents.eventId });
      consumed = ev.length;
    }
    const r = f.result;
    const [row] = await tx.update(t.providerPulls).set({
      status: f.status, errorCode: f.errorCode ?? null, finishedAt: new Date(), uploadId: f.uploadId ?? null, eventsConsumed: consumed,
      ...(f.skipped ? { skippedRecords: f.skipped } : {}), ...(f.unreadable ? { unreadableEvents: f.unreadable } : {}),
      ...(r ? { pages: r.pages, records: f.recordCount ?? r.records.length, requests: r.requests, retries: r.retries, nextCursor: r.nextCursor } : {}),
    }).where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.id, pullId))).returning();
    await serverAudit(tx, ctx, "provider_pull_finished", "provider_pull", pullId,
      `Provider API pull ${f.status}${f.errorCode ? ` (${f.errorCode})` : ""}: ${row.pages} page(s), ${row.records} record(s), ${row.retries} retr${row.retries === 1 ? "y" : "ies"}, ${consumed} webhook event(s) answered`,
      { pullId, connectionId, status: f.status, errorCode: f.errorCode ?? null, pages: row.pages, records: row.records, requests: row.requests, retries: row.retries, eventsConsumed: consumed, uploadId: row.uploadId, skippedRecords: row.skippedRecords, unreadableEvents: row.unreadableEvents });
    return row;
  });
}

const PULL_MESSAGE: Record<string, string> = {
  key_unavailable: "The server does not hold this connection's API key or credentials (or cannot open them). Nothing was read.",
  client_error: "The provider refused the request (a 4xx answer other than an authentication refusal). Nothing was stored.",
  bad_page: "The provider answered with a page Clearline could not read. Nothing was stored.",
  deadline: "The pull ran out of time. Nothing was stored; try a shorter date range.",
  abandoned: "The pull stopped before finishing (still running after the time limit).",
  unauthorised: "The provider refused the API key. Nothing was stored.",
  rate_limited: "The provider kept rate-limiting the requests. Nothing was stored; try again later.",
  provider_error: "The provider's API kept failing. Nothing was stored; try again later.",
};

const pullMessage = (code: string) => PULL_MESSAGE[code] ?? (code.startsWith("http_") ? `The provider could not be reached (${code.slice(5).replace(/_/g, " ")}). Nothing was stored.` : `The pull failed (${code.replace(/_/g, " ")}).`);
/** The latest calendar day anywhere on Earth now (UTC+14). */
const latestToday = (d: Date) => new Date(d.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);
export const PullInput = z.object({ from: z.string().max(10), to: z.string().max(10) }).strict();
const MAX_RANGE_DAYS = 366;

/** feat/bvnk: a named connector's pending webhook transactions (opened), with the event ids they came from. */
async function pendingWebhookRecords(tx: Tx, orgId: string, connectionId: string): Promise<{ eventIds: string[]; records: JsonValue[]; unreadable: number }> {
  const rows = await tx.select({ eventId: t.providerWebhookEvents.eventId, kek: t.providerWebhookEvents.payloadKekId, sealed: t.providerWebhookEvents.payloadSealed })
    .from(t.providerWebhookEvents).where(and(eq(t.providerWebhookEvents.orgId, orgId), eq(t.providerWebhookEvents.connectionId, connectionId), isNull(t.providerWebhookEvents.pullId)))
    .orderBy(t.providerWebhookEvents.receivedAt);
  const records: JsonValue[] = [];
  // an event that no longer opens (e.g. its KMS key was retired) is consumed and counted, never left to block every
  // later pull: the API pull of its range still reads the same transaction
  let unreadable = 0;
  for (const r of rows) {
    if (!r.kek || !r.sealed) continue;
    try { records.push(parseJson(await openSecret(r.kek, r.sealed, webhookPayloadContext(orgId, connectionId, r.eventId)))); } catch { unreadable++; }
  }
  return { eventIds: rows.map((r) => r.eventId), records, unreadable };
}

/**
 * Pull the connection's records from the provider's API into a new upload (mapped with the template's current version
 * and validated), for a person to confirm. Records already imported are reported as duplicates by validation, and
 * normalising them again changes nothing. Idempotent per key.
 */
export async function pullProviderConnection(ctx: TenantContext, connectionId: string, idempotencyKey: string, deps: ProviderPullDeps = {}, input?: unknown) {
  require(ctx, "merchant_upload");
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!providerApiEnabled(deps.env)) throw off();
  if (!ConnectionId.safeParse(connectionId).success) throw new AccessDenied(404, "Not found.");
  const now = deps.now ?? (() => new Date());
  // feat/bvnk: a date range (inclusive days) for connectors that read one
  let range: PullRange | undefined;
  if (input !== undefined && input !== null && !(typeof input === "object" && Object.keys(input).length === 0)) {
    const r = PullInput.safeParse(input);
    // "not in the future" is judged by the latest time zone (UTC+14), so a merchant east of UTC can pull its own today
    if (!r.success || !validRange(r.data) || (Date.parse(r.data.to) - Date.parse(r.data.from)) / 86_400_000 >= MAX_RANGE_DAYS || r.data.to > latestToday(now())) {
      throw new RequestRefused(422, "RANGE_INVALID", `Give a date range as two real days (YYYY-MM-DD), from on or before to, at most ${MAX_RANGE_DAYS} days, not in the future.`);
    }
    range = r.data;
  }

  const start = await tenantTx(ctx, async (tx) => {
    await requireLive(tx, ctx.orgId);
    const [conn] = await tx.select().from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.id, connectionId)));
    if (!conn) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, conn.entityId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.orgId}|provider-pull|${connectionId}`}))`);
    const [prev] = await tx.select().from(t.providerPulls).where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.idempotencyKey, key)));
    if (prev) {
      if (prev.connectionId !== connectionId || prev.startedBy !== ctx.userId || (prev.rangeFrom ?? null) !== (range?.from ?? null) || (prev.rangeTo ?? null) !== (range?.to ?? null)) {
        throw new RequestRefused(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different request.");
      }
      return { replay: prev } as const;
    }
    if (conn.status !== "active") throw new RequestRefused(409, "CONNECTION_DISABLED", "This provider API connection is disabled.");
    if (conn.connector !== "generic" && !range) throw new RequestRefused(422, "RANGE_INVALID", "Choose the date range to pull (from and to).");
    if (conn.connector === "generic" && range) throw new RequestRefused(422, "RANGE_INVALID", "This connection reads no date range.");
    const stale = await tx.update(t.providerPulls).set({ status: "failed", errorCode: "abandoned", finishedAt: now() })
      .where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.connectionId, connectionId), eq(t.providerPulls.status, "running"),
        lt(t.providerPulls.startedAt, new Date(now().getTime() - STALE_PULL_MINUTES * 60_000)))).returning({ id: t.providerPulls.id });
    for (const s of stale) await serverAudit(tx, ctx, "provider_pull_finished", "provider_pull", s.id, "Provider API pull failed (abandoned: still running after the time limit)", { pullId: s.id, connectionId, status: "failed", errorCode: "abandoned" });
    const [running] = await tx.select({ id: t.providerPulls.id }).from(t.providerPulls)
      .where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.connectionId, connectionId), eq(t.providerPulls.status, "running")));
    if (running) throw new RequestRefused(409, "PULL_RUNNING", "A pull from this connection is already running.");
    const tpl = await latestTemplate(tx, ctx.orgId, conn.fileType, conn.templateName);
    if (!tpl) throw new RequestRefused(409, "NO_MAPPING_TEMPLATE", "This connection's mapping template no longer exists or no longer reads this merchant's provider.");
    // resume from where the last completed pull ended (the last page is read again: never skip a record)
    const [last] = await tx.select({ c: t.providerPulls.nextCursor }).from(t.providerPulls)
      .where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.connectionId, connectionId), inArray(t.providerPulls.status, ["succeeded", "unchanged"])))
      .orderBy(desc(t.providerPulls.startedAt)).limit(1);
    const [pull] = await tx.insert(t.providerPulls).values({
      orgId: ctx.orgId, connectionId, entityId: conn.entityId, idempotencyKey: key, templateId: tpl.id, templateVersion: tpl.version,
      startCursor: conn.connector === "generic" ? last?.c ?? null : null, startedBy: ctx.userId, rangeFrom: range?.from ?? null, rangeTo: range?.to ?? null,
    }).returning();
    await serverAudit(tx, ctx, "provider_pull_started", "provider_pull", pull.id, `Provider API pull started (mapping template version ${tpl.version}${range ? `; ${range.from} to ${range.to}` : ""})`,
      { pullId: pull.id, connectionId, templateId: tpl.id, templateVersion: tpl.version, resumed: conn.connector === "generic" && last?.c != null, ...(range ? { range } : {}) });
    // feat/bvnk: a named connector's credentials (encrypted) and the webhook transactions waiting for this pull
    const cred = conn.connector === "generic" ? undefined : (await tx.select().from(t.providerApiCredentials)
      .where(and(eq(t.providerApiCredentials.orgId, ctx.orgId), eq(t.providerApiCredentials.connectionId, connectionId))))[0];
    return { conn, pull, cred } as const;
  }).catch((e) => {
    if (dbCode(e) === "23505") throw new RequestRefused(409, "PULL_RUNNING", "A pull from this connection is already running.");
    throw e;
  });

  const label = (await tenantRead(ctx, (tx) => dataModeOf(tx, ctx.orgId))).label;
  if ("replay" in start) return { status: 200, replayed: true, body: { label, pull: pullView(start.replay!), upload: null as UploadSummary | null } };
  const { conn, pull, cred } = start;
  const fail = async (errorCode: string, result?: PullResult, apiCode = "PROVIDER_PULL_FAILED") => {
    await finishPull(ctx, pull.id, connectionId, { status: "failed", errorCode, result });
    throw new RequestRefused(409, apiCode, pullMessage(errorCode));
  };

  const named = conn.connector === "generic" ? null : CONNECTORS[conn.connector as ConnectorId];
  let credential: PullCredential | null = null;
  let config: PullConfig;
  if (named) {
    try {
      credential = cred ? named.pullCredential(JSON.parse(await openSecret(cred.kekId, cred.sealed, credentialsContext(ctx.orgId, connectionId))) as Record<string, unknown>) : null;
    } catch { credential = null; }
    config = PullConfig.parse(named.pullConfig((conn.config as { settings: Record<string, unknown> }).settings, deps.connectorHost));
  } else {
    credential = resolveSecret("api_key", conn.apiKeyRef, deps.env ?? process.env);
    config = PullConfig.parse(conn.config);
  }
  if (!credential) return fail("key_unavailable", undefined, "PROVIDER_KEY_UNAVAILABLE");
  let result: PullResult;
  let eventIds: string[] | undefined;
  let skipped = 0, unreadable = 0;
  try {
    result = await pullRecords(config, credential, pull.startCursor, deps.pull, range);
  } catch (e) {
    if (e instanceof PullError) return fail(e.code);
    await finishPull(ctx, pull.id, connectionId, { status: "failed", errorCode: "internal" }).catch(() => undefined);
    throw e;
  }
  if (named) {
    // a verified webhook's transaction is one more record of this pull (the API's own copy wins when both are present)
    let hooks: { eventIds: string[]; records: JsonValue[]; unreadable: number };
    try { hooks = await tenantRead(ctx, (tx) => pendingWebhookRecords(tx, ctx.orgId, connectionId)); } catch { return fail("webhook_payload_unreadable", result); }
    eventIds = hooks.eventIds;
    const seen = new Set(result.records.map((r) => named.recordId(r)).filter((x): x is string => x !== null));
    for (const r of hooks.records) { const id = named.recordId(r); if (id === null || !seen.has(id)) { result.records.push(r); if (id) seen.add(id); } }
    // money into the merchant only: payouts, fees or conversions in the wallet's ledger are never imported as payments
    const kept = result.records.filter((r) => named.includeRecord(r));
    skipped = result.records.length - kept.length;
    unreadable = hooks.unreadable;
    result.records = kept.map((r) => named.prepareRecord(r));
  }
  if (!result.records.length) {
    const row = await finishPull(ctx, pull.id, connectionId, { status: "unchanged", result, eventIds, skipped, unreadable });
    return { status: 200, replayed: false, body: { label, pull: pullView(row), upload: null as UploadSummary | null } };
  }

  const day = now().toISOString().slice(0, 10);
  const k = key.slice(0, 100);
  let uploadId: string | undefined;
  try {
    const up = await createUpload(ctx, { entityId: conn.entityId, fileType: conn.fileType as "provider_export", fileName: `${conn.name} API pull ${day}.json`, bytes: recordsFile(result.records) }, `${k}:store`, deps.storage);
    uploadId = up.upload.id;
    await setUploadMapping(ctx, uploadId, { templateId: pull.templateId }, `${k}:map`, deps.storage);
    const validated = await validateUpload(ctx, uploadId, `${k}:validate`, deps.storage);
    const row = await finishPull(ctx, pull.id, connectionId, { status: "succeeded", result, uploadId, eventIds, skipped, unreadable });
    return { status: 201, replayed: false, body: { label, pull: pullView(row), upload: validated.body as UploadSummary | null } };
  } catch (e) {
    if (e instanceof RequestRefused && e.code === "DUPLICATE_UPLOAD") {
      // exactly these records were pulled before: nothing new to import
      const row = await finishPull(ctx, pull.id, connectionId, { status: "unchanged", result, eventIds, skipped, unreadable });
      return { status: 200, replayed: false, body: { label, pull: pullView(row), upload: null as UploadSummary | null } };
    }
    const code = e instanceof RequestRefused ? e.code.toLowerCase().replace(/[^a-z_]/g, "_").slice(0, 60) : "internal";
    await finishPull(ctx, pull.id, connectionId, { status: "failed", errorCode: code, result }).catch(() => undefined);
    if (e instanceof RequestRefused && uploadId) {
      throw new RequestRefused(e.status, e.code, `${e.message} The pulled records are kept as upload ${uploadId} (not mapped); map it by hand or delete it.`);
    }
    throw e;
  }
}

/** The pulls of one connection, newest first. */
export async function listProviderPulls(ctx: TenantContext, connectionId: string) {
  require(ctx, "read");
  if (!ConnectionId.safeParse(connectionId).success) throw new AccessDenied(404, "Not found.");
  return tenantRead(ctx, async (tx) => {
    const [c] = await tx.select({ entityId: t.providerApiConnections.entityId }).from(t.providerApiConnections).where(and(eq(t.providerApiConnections.orgId, ctx.orgId), eq(t.providerApiConnections.id, connectionId)));
    if (!c) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, c.entityId);
    const rows = await tx.select().from(t.providerPulls).where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.connectionId, connectionId))).orderBy(desc(t.providerPulls.startedAt)).limit(200);
    return { pulls: rows.map(pullView) };
  });
}

// ---------------------------------------------------------------------------------------------
// Webhook receiver (no session: the delivery proves itself with its signature)
// ---------------------------------------------------------------------------------------------

export type WebhookAnswer = { status: 200; body: { received: true } } | { status: 400; body: { error: "Refused." } };
const REFUSED: WebhookAnswer = { status: 400, body: { error: "Refused." } };
const RECEIVED: WebhookAnswer = { status: 200, body: { received: true } };

/**
 * Verify and record one webhook delivery. Every failure gets the same answer (no detail); a refusal for a known
 * connection is audited with its reason code. A second delivery of the same event id is answered "received" and is
 * not processed again.
 */
export async function receiveProviderWebhook(connectionId: string, delivery: { signature: string | null; body: Uint8Array; header?: (name: string) => string | null }, deps: { env?: Readonly<Record<string, string | undefined>>; nowSeconds?: number } = {}): Promise<WebhookAnswer> {
  if (!providerApiEnabled(deps.env) || !ConnectionId.safeParse(connectionId).success) return REFUSED;
  await assertRuntimeRole();
  const db = database();
  // feat/bvnk: a named connector's delivery is checked the provider's way, with the key from its encrypted credentials
  const [named] = (await db.execute(sql`select org_id, connector, kek_id, sealed from provider_connector_webhook_target(${connectionId})`)).rows as { org_id: string; connector: string; kek_id: string; sealed: string }[];
  if (named) return receiveConnectorWebhook(connectionId, named, delivery, deps);
  const [target] = (await db.execute(sql`select org_id, webhook_secret_ref from provider_webhook_target(${connectionId})`)).rows as { org_id: string; webhook_secret_ref: string }[];
  if (!target) return REFUSED;
  const verdict = verifyWebhook({
    secret: resolveSecret("webhook_secret", target.webhook_secret_ref, deps.env ?? process.env), body: delivery.body, signature: delivery.signature,
    nowSeconds: deps.nowSeconds ?? Math.floor(Date.now() / 1000),
  });
  if (!verdict.ok) {
    await db.execute(sql`select provider_webhook_refused(${connectionId}, ${verdict.reason})`);
    return REFUSED;
  }
  const [r] = (await db.execute(sql`select provider_webhook_record(${connectionId}, ${verdict.eventId}, ${verdict.bodySha256}, ${verdict.signedAt.toISOString()}::timestamptz) as outcome`)).rows as { outcome: string }[];
  return r?.outcome === "accepted" || r?.outcome === "duplicate" ? RECEIVED : REFUSED;
}

async function receiveConnectorWebhook(connectionId: string, target: { org_id: string; connector: string; kek_id: string; sealed: string },
  delivery: { signature: string | null; body: Uint8Array; header?: (name: string) => string | null }, deps: { nowSeconds?: number }): Promise<WebhookAnswer> {
  const db = database();
  const connector = CONNECTORS[target.connector as ConnectorId];
  if (!connector) return REFUSED;
  const signature = delivery.header ? delivery.header(connector.signatureHeader) : delivery.signature;
  // an unsigned or malformed delivery is refused before any key is opened (no KMS call for it)
  if (!connector.signatureWellFormed(signature)) {
    await db.execute(sql`select provider_webhook_refused(${connectionId}, ${"malformed_signature"})`);
    return REFUSED;
  }
  let secret: string | null = null;
  try { secret = await openSecret(target.kek_id, target.sealed, webhookKeyContext(target.org_id, connectionId)); } catch { secret = null; }
  const verdict = connector.verifyWebhook({
    secret, body: delivery.body, signature,
    now: new Date((deps.nowSeconds ?? Math.floor(Date.now() / 1000)) * 1000),
  });
  if (!verdict.ok) {
    await db.execute(sql`select provider_webhook_refused(${connectionId}, ${verdict.reason})`);
    return REFUSED;
  }
  // the transaction the event carries is kept only encrypted, until the next pull processes it like an API record
  let kek: string | null = null, payload: string | null = null;
  if (verdict.record) {
    const box = await sealSecret(stringifyExact(verdict.record), webhookPayloadContext(target.org_id, connectionId, verdict.eventId)).catch(() => null);
    if (!box) return REFUSED;
    kek = box.kekId; payload = box.sealed;
  }
  const [r] = (await db.execute(sql`select provider_connector_webhook_record(${connectionId}, ${verdict.eventId}, ${verdict.bodySha256}, ${verdict.signedAt.toISOString()}::timestamptz, ${kek}, ${payload}) as outcome`)).rows as { outcome: string }[];
  return r?.outcome === "accepted" || r?.outcome === "duplicate" ? RECEIVED : REFUSED;
}

// ---------------------------------------------------------------------------------------------
// feat/bvnk: a connector's starting mapping, and the settings page's view
// ---------------------------------------------------------------------------------------------

/**
 * Save a connector's starting mapping as an ordinary mapping template (Finance or Payment Operations, who own
 * mappings). Saving it again adds nothing when unchanged; a person may later save version 2 with corrected fields.
 */
export async function saveConnectorTemplate(ctx: TenantContext, connector: string, idempotencyKey: string) {
  const c = (CONNECTORS as Record<string, (typeof CONNECTORS)[ConnectorId] | undefined>)[connector];
  if (!c) throw new AccessDenied(404, "Not found.");
  const { saveMappingTemplate } = await import("./mapping-templates");
  return saveMappingTemplate(ctx, { fileType: "provider_export", name: c.templateName, headers: [...c.headers], mapping: c.mapping }, idempotencyKey);
}

export interface ConnectorPanel {
  connector: ConnectorId; label: string; enabled: boolean; kmsConfigured: boolean; templateSaved: boolean; templateVersion: number | null;
  connections: (ConnectionView & { lastPull: PullView | null; lastSuccess: string | null; pulls: PullView[]; webhookPath: string })[];
}

/** What Settings shows for one connector: its connections, last sync, counts and errors (the sync log). */
export async function connectorPanel(ctx: TenantContext, connector: ConnectorId): Promise<ConnectorPanel> {
  require(ctx, "read");
  const c = CONNECTORS[connector];
  const list = await listProviderConnections(ctx);
  const mine = list.connections.filter((x) => x.connector === connector);
  return tenantRead(ctx, async (tx) => {
    const tpl = await latestTemplate(tx, ctx.orgId, "provider_export", c.templateName);
    const connections = [];
    for (const conn of mine) {
      const pulls = (await tx.select().from(t.providerPulls).where(and(eq(t.providerPulls.orgId, ctx.orgId), eq(t.providerPulls.connectionId, conn.id)))
        .orderBy(desc(t.providerPulls.startedAt)).limit(20)).map(pullView);
      const ok = pulls.find((p) => p.status === "succeeded" || p.status === "unchanged");
      connections.push({ ...conn, pulls, lastPull: pulls[0] ?? null, lastSuccess: ok?.finishedAt ?? null, webhookPath: `/api/control/provider-webhooks/${conn.id}` });
    }
    return { connector, label: c.label, enabled: list.enabled, kmsConfigured: list.kmsConfigured, templateSaved: !!tpl, templateVersion: tpl?.version ?? null, connections };
  });
}
