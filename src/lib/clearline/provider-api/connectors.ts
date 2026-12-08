/**
 * feat/bvnk: named provider connectors on top of the generic provider API adapter. A connector says, for one provider,
 * what a merchant Admin enters (settings + credentials, the credentials stored only encrypted), how a pull reads the
 * provider's API (a PullConfig for the generic, SSRF-safe pull, with a date range), how a webhook delivery is verified,
 * and which mapping template turns its records into the provider-export fields a CSV upload maps to. Adding a provider
 * (e.g. Triple-A) is one more entry here plus its mapping; the pull, the upload pipeline, the sync log, the encrypted
 * credentials and the webhook receiver are shared. Pure.
 */
import type { z } from "zod";
import type { JsonValue } from "@/lib/clearline/ingest/json";
import type { Mapping } from "@/lib/clearline/mapping";
import type { PullConfig } from "./pull";
import * as bvnk from "./bvnk";

export type WebhookCheck =
  | { ok: true; eventId: string; event: string | null; bodySha256: string; signedAt: Date; record: Record<string, JsonValue> | null }
  | { ok: false; reason: "too_large" | "malformed_signature" | "bad_signature" | "malformed_body" | "no_event_id" | "secret_unavailable" | "stale_timestamp" };

export interface ProviderConnector {
  id: "bvnk";
  label: string;
  settings: z.ZodType<Record<string, unknown>>;
  credentials: z.ZodType<{ webhookSecret?: string } & Record<string, unknown>>;
  /** `host` only for tests (a local stand-in). */
  pullConfig(settings: Record<string, unknown>, host?: string): PullConfig;
  /** The credential the pull signs with, from the stored credentials. */
  pullCredential(credentials: Record<string, unknown>): string | { hawkId: string; hawkKey: string };
  signatureHeader: string;
  /** Whether a delivery's signature header could be valid at all (checked before any key is opened). */
  signatureWellFormed(signature: string | null | undefined): boolean;
  verifyWebhook(input: { secret: string | null; body: Uint8Array; signature: string | null; now: Date }): WebhookCheck;
  recordId(r: JsonValue): string | null;
  /** Fill optional fields the mapping reads (as null) so a pull of records that lack them still maps. */
  prepareRecord(r: JsonValue): JsonValue;
  /** Whether a record is money into the merchant (anything else is never imported as a customer payment). */
  includeRecord(r: JsonValue): boolean;
  templateName: string;
  mapping: Mapping;
  headers: readonly string[];
}

export const CONNECTORS: Readonly<Record<"bvnk", ProviderConnector>> = {
  bvnk: {
    id: "bvnk",
    label: "BVNK",
    settings: bvnk.BvnkSettings as unknown as z.ZodType<Record<string, unknown>>,
    credentials: bvnk.BvnkCredentials as unknown as z.ZodType<{ webhookSecret?: string } & Record<string, unknown>>,
    pullConfig: (s, host) => bvnk.bvnkPullConfig(s as bvnk.BvnkSettings, host),
    pullCredential: (c) => ({ hawkId: String(c.hawkId), hawkKey: String(c.hawkKey) }),
    signatureHeader: bvnk.BVNK_SIGNATURE_HEADER,
    signatureWellFormed: bvnk.bvnkSignatureWellFormed,
    verifyWebhook: bvnk.verifyBvnkWebhook,
    recordId: bvnk.bvnkRecordId,
    prepareRecord: bvnk.bvnkPrepareRecord,
    includeRecord: bvnk.bvnkIsIncoming,
    templateName: bvnk.BVNK_TEMPLATE_NAME,
    mapping: bvnk.BVNK_MAPPING,
    headers: bvnk.BVNK_HEADERS,
  },
};
export type ConnectorId = keyof typeof CONNECTORS;
export const CONNECTOR_IDS = Object.keys(CONNECTORS) as ConnectorId[];
