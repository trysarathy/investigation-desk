/**
 * v4 M5 (mockup 07-developers): what an API key is, without I/O. A key is `cl_live_` or `cl_test_` plus 48 random hex
 * characters (192 bits). Clearline stores its SHA-256, the first four and the last four characters, and never the key.
 */
export const API_SCOPES = ["transfers:read", "matches:read", "exceptions:read"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const API_SCOPE_HELP: Record<ApiScope, string> = {
  "transfers:read": "On-chain transfers Clearline has read",
  "matches:read": "Matches and the reason for each",
  "exceptions:read": "Exceptions and their status",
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
