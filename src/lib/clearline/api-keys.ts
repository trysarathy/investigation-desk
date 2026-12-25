/**
 * v4 M5 (mockup 07-developers): what an API key is, without I/O. A key is `cl_live_` or `cl_test_` plus 48 random hex
 * characters (192 bits). Clearline stores its SHA-256, the first four and the last four characters, and never the key.
 */
export const API_SCOPES = ["transfers:read", "matches:read", "exceptions:read", "invoices:read", "wallets:read"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const API_SCOPE_HELP: Record<ApiScope, string> = {
  "transfers:read": "On-chain transfers Clearline has read",
  "matches:read": "Matches and the reason for each",
  "exceptions:read": "Exceptions and their status",
  "invoices:read": "Invoices with their status and open amount",
  "wallets:read": "Your listed wallets and how far each is read",
};
export const API_KEY_DAYS = [30, 90, 180, 365] as const;
export const API_KEY_RE = /^cl_(live|test)_[0-9a-f]{48}$/;
/** How long the old key keeps working after a rotation (drizzle/0116 app_rotate_api_key). */
export const ROTATION_HOURS = 24;

/** "live" only for an organisation with live data; every sample or demo workspace gets test keys. */
export const apiKeyMode = (dataMode: string): "live" | "test" => (dataMode === "live" ? "live" : "test");
export const maskedKey = (prefix: string, last4: string) => `${prefix}${"•".repeat(12)}${last4}`;

export type ApiKeyStatus = "active" | "stopping" | "expired" | "revoked";
export const API_KEY_STATUS: Record<ApiKeyStatus, string> = { active: "Active", stopping: "Replaced, stopping", expired: "Expired", revoked: "Revoked" };
export function apiKeyStatus(k: { expiresAt: string; revokedAt: string | null; replacedBy: string | null }, now: number): ApiKeyStatus {
  if (k.revokedAt) return "revoked";
  if (Date.parse(k.expiresAt) <= now) return "expired";
  return k.replacedBy ? "stopping" : "active";
}

/** The Logs tab (B121): "/api/control/v1/transfers" → "/v1/transfers". Anything else (openapi.json, unknown) is not recorded. */
export function apiLogPath(pathname: string): string | null {
  const m = /^\/api\/control(\/v1\/[a-z_]{1,40})\/?$/.exec(pathname);
  if (m) return m[1];
  // B179–B182, B184: one resource by its id is kept as the route's pattern, so an id is never written to the log (drizzle/0144)
  const one = /^\/api\/control(\/v1\/(?:exceptions|matches|invoices|wallets|transfers))\/[^/]{1,300}\/?$/.exec(pathname);
  return one ? `${one[1]}/{id}` : null;
}
/** A status in plain words for the Logs tab; the number is shown beside it. */
export function apiLogResult(status: number): { label: string; ok: boolean } {
  if (status >= 200 && status < 300) return { label: "OK", ok: true };
  const words: Record<number, string> = { 400: "Bad parameter", 401: "Key refused", 403: "Scope missing", 404: "Not found", 429: "Rate limited", 500: "Server error" };
  return { label: words[status] ?? (status >= 500 ? "Server error" : "Refused"), ok: false };
}

/** One request of the Logs tab, as the server reads it (src/server/api-keys.ts). */
export interface ApiLogEntry { at: string; keyName: string; key: string; method: string; path: string; status: number; durationMs: number }
export const API_LOG_CSV_HEADER = ["time_utc", "key_name", "key", "method", "path", "status", "result", "duration_ms"] as const;
/**
 * The Logs tab's "Export CSV" (B141): the same columns as the screen, newest first, the time in full UTC. The key column
 * is the masked prefix…last4 the screen shows, never the key. Cells are made safe for a spreadsheet by the caller.
 */
export function apiLogCsvRows(rows: readonly ApiLogEntry[]): string[][] {
  return [[...API_LOG_CSV_HEADER], ...rows.map((r) => [r.at, r.keyName, r.key, r.method, r.path, String(r.status), apiLogResult(r.status).label, String(r.durationMs)])];
}
