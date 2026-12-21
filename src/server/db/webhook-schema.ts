import { integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** v4 M5 part 4 (drizzle/0119): signed webhooks. All three tables are read-only for the app role; app_*_webhook* functions write them. */
export const webhookEndpoints = pgTable("webhook_endpoints", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  id: uuid("id").notNull(),
  url: text("url").notNull(),
  events: text("events").array().notNull(),
  secretEnc: text("secret_enc").notNull(),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  removedAt: ts("removed_at"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);

export const webhookDeliveries = pgTable("webhook_deliveries", {
  orgId: uuid("org_id").notNull(),
  id: uuid("id").notNull().defaultRandom(),
  endpointId: uuid("endpoint_id").notNull(),
  eventId: uuid("event_id").notNull(),
  eventType: text("event_type").notNull(),
  recordId: text("record_id").notNull(),
  entityId: text("entity_id"),
  recordStatus: text("record_status").notNull(),
  eventAt: ts("event_at").notNull().defaultNow(),
  state: text("state").$type<"waiting" | "delivered" | "failed" | "cancelled">().notNull().default("waiting"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);

/** The retry log: one row per try, never changed. */
export const webhookAttempts = pgTable("webhook_attempts", {
  orgId: uuid("org_id").notNull(),
  deliveryId: uuid("delivery_id").notNull(),
  attempt: integer("attempt").notNull(),
  at: ts("at").notNull(),
  httpStatus: integer("http_status"),
  error: text("error"),
  durationMs: integer("duration_ms").notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.deliveryId, t.attempt] })]);
