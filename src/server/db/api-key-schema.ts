import { bigint, integer, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * v4 M5 (drizzle/0116): API keys. Read-only for the app role; written by an unscoped Admin through app_create_api_key /
 * app_rotate_api_key / app_revoke_api_key. The key_sha256 column is left out on purpose: the app role may not read it.
 */
export const apiKeys = pgTable("api_keys", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  id: uuid("id").notNull().defaultRandom(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  last4: text("last4").notNull(),
  scopes: text("scopes").array().notNull(),
  validDays: integer("valid_days").notNull(),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  lastUsedAt: ts("last_used_at"),
  replacedBy: uuid("replaced_by"),
  revokedAt: ts("revoked_at"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);

/** v4 M5 (drizzle/0133, B121): one row per /v1 request with a working key, kept 30 days. Written only by app_log_api_request. */
export const apiRequestLog = pgTable("api_request_log", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  id: bigint("id", { mode: "number" }).notNull(),
  keyId: uuid("key_id").notNull(),
  at: ts("at").notNull().defaultNow(),
  method: text("method").notNull(),
  path: text("path").notNull(),
  status: smallint("status").notNull(),
  durationMs: integer("duration_ms").notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);
