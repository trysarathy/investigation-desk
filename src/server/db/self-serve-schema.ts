/**
 * v1/self-serve (drizzle/0100): SELF-SERVE ORGANISATIONS, created by self sign-up (CLEARLINE_SELF_SIGNUP=1), with
 * their limits, last activity, inactivity warning, suspension and deletion; and every acceptance of the Terms of Use
 * and Privacy Policy. Members read their own organisation's row (forced RLS); only prov_* functions write either table.
 * An organisation without a self_serve_orgs row (invited, created by the platform console, or a sample company) is
 * never touched by the self-serve limits or the inactivity clean-up.
 */
import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const selfServeOrgs = pgTable("self_serve_orgs", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id),
  ownerUserId: text("owner_user_id").notNull().references(() => users.id),
  country: text("country").notNull(),
  baseCurrency: text("base_currency").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  maxUploadBytes: bigint("max_upload_bytes", { mode: "number" }).notNull().default(52_428_800),
  maxPaymentRows: integer("max_payment_rows").notNull().default(20_000),
  maxMembers: integer("max_members").notNull().default(5),
  limitsRaisedBy: text("limits_raised_by").references(() => users.id),
  limitsRaisedAt: ts("limits_raised_at"),
  lastActiveAt: ts("last_active_at").notNull().defaultNow(),
  inactivityWarnedAt: ts("inactivity_warned_at"),
  suspendedAt: ts("suspended_at"),
  suspendedBy: text("suspended_by").references(() => users.id),
  deletedAt: ts("deleted_at"),
  deletedBy: text("deleted_by").references(() => users.id),
  deletedReason: text("deleted_reason"),
});

export const termsAcceptances = pgTable("terms_acceptances", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull().references(() => users.id),
  orgId: uuid("org_id").references(() => organizations.id),
  policyVersion: text("policy_version").notNull(),
  pilotDataClause: boolean("pilot_data_clause").notNull(),
  acceptedAt: ts("accepted_at").notNull().defaultNow(),
});
