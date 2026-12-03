/**
 * v1/email-access part B (drizzle/0098): one row per SAMPLE COMPANY (organizations.data_mode 'sample_company'): its
 * code, who created it, the build's progress, and when a reset retired it. Members read their own row (forced RLS);
 * only the prov_sample_* functions write it. Nothing is ever deleted.
 */
import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const sampleCompanies = pgTable("sample_companies", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id),
  code: text("code").notNull().unique("sample_companies_code_uq"),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  unitsDone: integer("units_done").notNull().default(0),
  unitsTotal: integer("units_total").notNull(),
  leaseUntil: ts("lease_until"),
  finishedAt: ts("finished_at"),
  replaces: uuid("replaces").references(() => organizations.id),
  retiredAt: ts("retired_at"),
  retiredBy: text("retired_by").references(() => users.id),
  replacedBy: uuid("replaced_by").references(() => organizations.id),
});
