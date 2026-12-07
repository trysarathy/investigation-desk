/**
 * feat/bvnk: the BVNK connector, built from BVNK's PUBLIC docs only (no sandbox keys yet). Pure.
 *
 * What is published, read 2026-12-07 (labels as in docs/integrations/BVNK.md):
 *  - [VERIFIED] Auth: Hawk, HMAC-SHA256, no payload hash (hawk.ts). Sandbox API host api.sandbox.bvnk.com.
 *  - [VERIFIED] GET /ledger/v1/transactions: "a paginated list of transactions for a specific wallet. Supports
 *    filtering by walletId and optional date range"; `filterMode` CREATED_AT (default) or UPDATED_AT.
 *  - [VERIFIED] List paging: `page` from 0, `size` at most 100.
 *  - [VERIFIED] Webhooks: header x-signature = base64 HMAC-SHA256 of the RAW body under the hook's "Public key";
 *    every event has a unique `eventId`, an `event` name and a `data` object.
 * What is NOT published, so is an assumption here (each is one setting below; the live test decides):
 *  - [ASSUMPTION] the live API host (api.bvnk.com);
 *  - [ASSUMPTION] the names of the date-range parameters (startDate / endDate, YYYY-MM-DD);
 *  - [ASSUMPTION] the page envelope holds the records under `content` (the listed envelope fields pageable, last,
 *    totalPages … are those of a Spring page, which puts its items in `content`);
 *  - [ASSUMPTION] the record's field names (BVNK_MAPPING): the shape of BVNK's payment object. The mapping is an
 *    ordinary mapping template: a wrong field name is fixed by saving version 2 of the template, not by code.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { IngestError } from "@/lib/clearline/ingest";
import { JsonNumber, parseJson, type JsonValue } from "@/lib/clearline/ingest/json";
import type { Mapping } from "@/lib/clearline/mapping";
import type { PullConfig } from "./pull";
import { EVENT_ID_RE, WEBHOOK_MAX_BYTES } from "./webhook";

export const BVNK_HOSTS = { sandbox: "api.sandbox.bvnk.com", live: "api.bvnk.com" } as const;
export type BvnkEnvironment = keyof typeof BVNK_HOSTS;
export const BVNK_SIGNATURE_HEADER = "x-signature";
export const BVNK_TEMPLATE_NAME = "BVNK transactions (API)";

/** What a merchant Admin gives when connecting BVNK (stored only encrypted; never shown again). */
export const BvnkCredentials = z.object({
  hawkId: z.string().trim().min(4).max(200).regex(/^[^\s"]+$/, "The Hawk Auth ID has no spaces or quotes."),
  hawkKey: z.string().trim().min(8).max(500).regex(/^[^\s"]+$/, "The Hawk Auth Key has no spaces or quotes."),
  /** The webhook's "Public key" from the BVNK portal; without it webhooks are refused. */
  webhookSecret: z.string().trim().min(8).max(500).regex(/^[^\s"]+$/).optional(),
}).strict();
export type BvnkCredentials = z.infer<typeof BvnkCredentials>;

export const BvnkSettings = z.object({
  environment: z.enum(["sandbox", "live"]),
  walletId: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:-]+$/, "A BVNK wallet ID is letters, digits, '.', ':', '_' or '-'."),
}).strict();
export type BvnkSettings = z.infer<typeof BvnkSettings>;

/**
 * The pull configuration of a BVNK connection (the generic, SSRF-safe pull reads it). `host` is for tests only
 * (a local stand-in); a real connection always uses BVNK_HOSTS.
 */
export function bvnkPullConfig(s: BvnkSettings, host: string = BVNK_HOSTS[s.environment]): PullConfig {
  return {
    baseUrl: `https://${host}`, allowedHosts: [host.split(":")[0]], path: "/ledger/v1/transactions",
    query: { walletId: s.walletId, filterMode: "CREATED_AT" },
    recordsPath: "content",
    pagination: { kind: "page", pageParam: "page", pageSizeParam: "size", firstPage: 0 },
    pageSize: 100,
    auth: { scheme: "hawk" },
    dateRange: { fromParam: "startDate", toParam: "endDate" },
    minIntervalMs: 250, maxRetries: 4, maxPages: 200,
  };
}

// ---------------------------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------------------------

export type BvnkWebhookRefusal = "too_large" | "malformed_signature" | "bad_signature" | "malformed_body" | "no_event_id" | "secret_unavailable";
export type BvnkWebhookVerdict =
  | { ok: true; eventId: string; event: string | null; bodySha256: string; signedAt: Date; record: Record<string, JsonValue> | null }
  | { ok: false; reason: BvnkWebhookRefusal };

/** The provider side (and tests): BVNK's signature for a body. */
export const signBvnkWebhook = (secret: string, body: Uint8Array | string) => createHmac("sha256", secret).update(body).digest("base64");

/**
 * Verify one BVNK delivery. Unsigned, wrongly signed, oversized or shapeless deliveries are refused with a reason code
 * (for the audit; the HTTP answer never says which). The signature covers the raw bytes exactly as received. BVNK signs
 * no timestamp, so replay is stopped by the event id store (a second delivery of an eventId is not processed again).
 * `record` is the event's `data` object when it names a transaction (an `id` or `uuid`); the pull treats it as one more
 * record, exactly like one read from the API.
 */
export function verifyBvnkWebhook(input: { secret: string | null; body: Uint8Array; signature: string | null; now: Date }): BvnkWebhookVerdict {
  if (input.body.byteLength > WEBHOOK_MAX_BYTES) return { ok: false, reason: "too_large" };
  if (!input.secret) return { ok: false, reason: "secret_unavailable" };
  const sig = input.signature?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(sig)) return { ok: false, reason: "malformed_signature" };
  const expected = createHmac("sha256", input.secret).update(input.body).digest();
  const given = Buffer.from(sig, "base64");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "bad_signature" };
  let body: JsonValue;
  try { body = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(input.body)); } catch (e) {
    if (e instanceof IngestError || e instanceof TypeError) return { ok: false, reason: "malformed_body" };
    throw e;
  }
  if (!isObject(body)) return { ok: false, reason: "malformed_body" };
  const id = body.eventId;
  if (typeof id !== "string" || !EVENT_ID_RE.test(id)) return { ok: false, reason: "no_event_id" };
  const data = body.data;
  const record = isObject(data) && (typeof data.id === "string" || typeof data.uuid === "string") ? data : null;
  return { ok: true, eventId: id, event: typeof body.event === "string" ? body.event.slice(0, 100) : null, bodySha256: createHash("sha256").update(input.body).digest("hex"), signedAt: input.now, record };
}

const isObject = (v: JsonValue | undefined): v is Record<string, JsonValue> => v !== null && v !== undefined && typeof v === "object" && !Array.isArray(v) && !(v instanceof JsonNumber);

/**
 * A record as the pull stores it: a transaction not yet paid has no on-chain `transactions` entry, so the mapped
 * columns transactions.0.hash / transactions.0.dateConfirmed would be missing from a pull of only such records and the
 * whole pull would fail to map. They are added as empty (null) values; nothing else is changed.
 */
export function bvnkPrepareRecord(r: JsonValue): JsonValue {
  if (!isObject(r)) return r;
  const txs = r.transactions;
  if (Array.isArray(txs) && txs.length && isObject(txs[0])) {
    const first = txs[0];
    if ("hash" in first && "dateConfirmed" in first) return r;
    return { ...r, transactions: [{ hash: null, dateConfirmed: null, ...first }, ...txs.slice(1)] };
  }
  return { ...r, transactions: [{ hash: null, dateConfirmed: null }] };
}

/** A record's own id (dedup within one pull: an API record and a webhook record of one transaction are one row). */
export function bvnkRecordId(r: JsonValue): string | null {
  if (!isObject(r)) return null;
  const v = r.uuid ?? r.id;
  return typeof v === "string" ? v : v instanceof JsonNumber ? v.text : null;
}

// ---------------------------------------------------------------------------------------------
// The starting mapping (an ordinary mapping template a Finance member saves; editable as version 2, 3 …)
// ---------------------------------------------------------------------------------------------

/**
 * BVNK transaction → the provider-export fields a CSV upload maps to (so normalising writes the same
 * provider_payment_records, quotes, invoices and claimed transfers). [ASSUMPTION] field names follow BVNK's payment
 * object (reference, uuid, status, displayCurrency, paidCurrency, feeCurrency, exchangeRate, address, transactions).
 * Statuses: COMPLETE → paid, UNDERPAID → underpaid, OVERPAID → overpaid, PENDING / PROCESSING → pending. EXPIRED and
 * CANCELLED have no Clearline meaning and reject their row (never guessed).
 */
export const BVNK_MAPPING: Mapping = {
  fileType: "provider_export",
  columns: {
    order_id: { header: "reference" },
    payment_id: { header: "uuid" },
    currency: { header: "displayCurrency.currency" },
    invoice_amount: { header: "displayCurrency.amount" },
    credited_fiat: { header: "displayCurrency.actual" },
    quoted_token_amount: { header: "paidCurrency.amount" },
    received_token_amount: { header: "paidCurrency.actual" },
    token_symbol: { header: "paidCurrency.currency" },
    network: { header: "address.protocol" },
    token_contract: { derive: "network_and_symbol" },
    deposit_address: { header: "address.address" },
    executed_rate: { header: "exchangeRate.rate" },
    fee: { header: "feeCurrency.actual" },
    status: { header: "status", statusValueMap: { COMPLETE: "paid", UNDERPAID: "underpaid", OVERPAID: "overpaid", PENDING: "pending", PROCESSING: "pending" } },
    tx_hash: { header: "transactions.0.hash" },
    created_at: { header: "dateCreated" },
    expires_at: { header: "expiryDate" },
    paid_at: { header: "transactions.0.dateConfirmed" },
  },
};

/** The headers BVNK_MAPPING reads (what the template is saved against). */
export const BVNK_HEADERS: readonly string[] = [...new Set(Object.values(BVNK_MAPPING.columns).flatMap((c) => (c.header ? [c.header] : [])))];
