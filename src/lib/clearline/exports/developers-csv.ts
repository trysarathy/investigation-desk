/**
 * B192: Developers > API keys and Webhook endpoints "Export CSV". The rows and words of the two tables on the screen,
 * in their order. A key is only ever its masked form (prefix…last4): the key itself is never stored, and its SHA-256
 * fingerprint is not exported either. An endpoint is its short form plus its id, never the full address (B143: an
 * address can carry a token in its path or query, and a file travels further than the screen); its secret is never read.
 */
import { API_KEY_STATUS, maskedKey, type ApiKeyStatus } from "@/lib/clearline/api-keys";
import { shortEndpoint, successRate } from "@/lib/clearline/api-v1/webhook-events";

export interface ApiKeyCsvRow { name: string; prefix: string; last4: string; scopes: string[]; status: ApiKeyStatus; createdAt: string; createdBy: string; lastUsedAt: string | null; expiresAt: string }
export interface WebhookEndpointCsvRow { id: string; url: string; events: string[]; createdAt: string; createdBy: string; tries24h: number; ok24h: number }

export const API_KEYS_CSV_HEADER = ["name", "key", "scopes", "status", "created_utc", "created_by", "last_used_utc", "expires_utc"] as const;
export const WEBHOOK_ENDPOINTS_CSV_HEADER = ["endpoint", "endpoint_id", "events", "created_utc", "created_by", "tries_24h", "answered_2xx_24h", "success_24h"] as const;

export function apiKeysCsvRows(rows: readonly ApiKeyCsvRow[]): string[][] {
  return [[...API_KEYS_CSV_HEADER], ...rows.map((k) => [k.name, maskedKey(k.prefix, k.last4), k.scopes.join(" "), API_KEY_STATUS[k.status], k.createdAt, k.createdBy, k.lastUsedAt ?? "", k.expiresAt])];
}

export function webhookEndpointsCsvRows(rows: readonly WebhookEndpointCsvRow[]): string[][] {
  return [[...WEBHOOK_ENDPOINTS_CSV_HEADER], ...rows.map((e) => [shortEndpoint(e.url), e.id, e.events.join(" "), e.createdAt, e.createdBy, String(e.tries24h), String(e.ok24h), successRate(e.ok24h, e.tries24h) ?? "Nothing sent"])];
}
