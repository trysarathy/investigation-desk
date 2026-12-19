import "server-only";
import { count, underLimit } from "./rate-limit";

/**
 * Step 12 (LATER B33): the per-visitor limit on First close "Run on my data" (POST /api/clearline/first-close/own).
 * Each run that would read the chain is checked against the signed-in account (10 an hour) and the client network
 * (30 an hour, skipped when the address is unknown: src/server/rate-limit.ts never pools unknown addresses), then counted.
 * Database-backed (auth_rate_events, HMAC-keyed), so it holds across instances.
 */
export function firstCloseRunLimiter(userId: string, ip: string | null): () => Promise<boolean> {
  return async () => {
    if (!(await underLimit("first_close_own_account", userId))) return false;
    if (!(await underLimit("first_close_own_ip", ip))) return false;
    await count("first_close_own_account", userId);
    await count("first_close_own_ip", ip);
    return true;
  };
}
