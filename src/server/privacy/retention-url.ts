/**
 * fix/retention-url-from-hosted-env: which login the retention pass uses.
 *
 * 1. DATABASE_RETENTION_URL, when set (unchanged: an operator can always point it at the owner login explicitly).
 * 2. Otherwise, on a hosted Neon deployment (CLEARLINE_DB_FROM_NEON=1), the same owner login the hosted build makes and
 *    migrates with (scripts/deploy/hosted-build.ts `loginUrl("owner")`): clearline_owner, CLEARLINE_OWNER_PASSWORD,
 *    PGHOST_UNPOOLED, CLEARLINE_DB_NAME (default "clearline"), optional CLEARLINE_DB_PORT, sslmode verify-full unless
 *    CLEARLINE_DB_SSLMODE=disable. No new secret is introduced: these variables already exist for the build.
 * 3. Otherwise undefined, and the caller refuses loudly as before.
 * Never logs or returns the password anywhere but the URL itself.
 */
export function retentionDatabaseUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  const explicit = env.DATABASE_RETENTION_URL?.trim();
  if (explicit) return explicit;
  if (env.CLEARLINE_DB_FROM_NEON !== "1") return undefined;
  const password = env.CLEARLINE_OWNER_PASSWORD;
  const host = env.PGHOST_UNPOOLED?.trim();
  if (!password || !host) return undefined;
  const db = env.CLEARLINE_DB_NAME ?? "clearline";
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(db)) return undefined;
  const port = env.CLEARLINE_DB_PORT ? `:${Number(env.CLEARLINE_DB_PORT)}` : "";
  const sslmode = env.CLEARLINE_DB_SSLMODE === "disable" ? "disable" : "verify-full";
  return `postgres://clearline_owner:${encodeURIComponent(password)}@${host}${port}/${db}?sslmode=${sslmode}`;
}
