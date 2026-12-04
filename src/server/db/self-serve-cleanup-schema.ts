/**
 * v1/self-serve part B (drizzle/0102): which UTC days each self-serve organisation had a member's activity (the
 * operator's "active workspaces per day", written by self_serve_touch), and the receipt of each self-serve
 * organisation whose data was erased (by the inactivity clean-up or after a platform operator deleted it). Neither
 * table is readable by the runtime or provisioning logins; security-definer functions read and write them.
 */
import { date, jsonb, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./schema";

export const selfServeActivityDays = pgTable("self_serve_activity_days", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  day: date("day", { mode: "string" }).notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.day] })]);

export const selfServeErasures = pgTable("self_serve_erasures", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id),
  deletionId: uuid("deletion_id").notNull(),
  erasedAt: timestamp("erased_at", { withTimezone: true, mode: "date" }).notNull(),
  counts: jsonb("counts").notNull(),
});
