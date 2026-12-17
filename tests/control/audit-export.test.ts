/**
 * Platform plan E2 against PostgreSQL: the audit-log export (CSV and JSON) holds every event in the range, the
 * database's whole-chain check and its own row check; an Admin only; the export is audited; an edited event shows as
 * FAILED in the file. Fictional seeded merchants. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { exportAuditLog } from "../../src/server/audit-export";

const users: Record<string, string> = {};
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
let admin: TenantContext;
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  await resetAndSeed();
  Object.assign(users, (await seedMerchantCases(ownerDb(), { password: PASSWORD, case3: "after_part_1" })).users);
  await runReconciliation(await ctx("ops@straits-demo.example"), "ENT-SG-01", `ae-${Date.now()}`);
  admin = await ctx("admin@straits-demo.example");
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("E2: audit-log export", () => {
  it("JSON: every event in the range, both checks passed, every hash recomputable from the file", async () => {
    const [{ n }] = await rows(sql`select count(*)::int as n from audit_events where org_id = ${admin.orgId} and at >= '2000-01-01' and at < ${today}::date + 1`);
    const r = await exportAuditLog(admin, { from: "2000-01-01", to: today, format: "json" });
    const j = JSON.parse(r.body);
    expect(j.events).toHaveLength(Number(n));
    expect(Number(n)).toBeGreaterThan(5);
    expect([j.chainCheck.ok, j.rangeCheck.ok, r.chainOk, r.rangeOk]).toEqual([true, true, true, true]);
    expect(new Set(j.events.map((e: { seq: string }) => e.seq)).size).toBe(j.events.length);
    expect(r.fileName).toBe(`clearline-audit-${admin.orgSlug}-2000-01-01-to-${today}.json`);
  });

  it("CSV: the checks, a header and one line per event; the export itself is audited with its hash", async () => {
    const r = await exportAuditLog(admin, { from: "2000-01-01", to: today, format: "csv" });
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[1]).toMatch(/^# Whole chain check \(database\): PASSED/);
    expect(lines[2]).toMatch(/^# Rows in this file: PASSED/);
    expect(lines.length - 4).toBe(r.rows);
    const [a] = await rows(sql`select details from audit_events where org_id = ${admin.orgId} and action = 'audit_log_exported' order by seq desc limit 1`);
    expect(a.details).toMatchObject({ format: "csv", events: r.rows, sha256: r.sha256, chainOk: true, rangeOk: true });
  });

  it("a narrow range holds only its days; bad ranges and other roles are refused", async () => {
    expect(JSON.parse((await exportAuditLog(admin, { from: "2001-01-01", to: "2001-01-02", format: "json" })).body).events).toEqual([]);
    await expect(exportAuditLog(admin, { from: today, to: "2001-01-01", format: "csv" })).rejects.toThrow();
    await expect(exportAuditLog(admin, { from: "2026-02-30", to: today, format: "csv" })).rejects.toThrow();
    for (const email of ["finance@straits-demo.example", "ops@straits-demo.example", "approver@straits-demo.example"]) {
      await expect(exportAuditLog(await ctx(email), { from: "2000-01-01", to: today, format: "csv" })).rejects.toBeInstanceOf(AccessDenied);
    }
  });

  it("an edited event shows as FAILED in the file, at that row", async () => {
    const pool = new Pool({ connectionString: process.env.CLEARLINE_TEST_OWNER_URL, max: 1 });
    try {
      await pool.query("begin; alter table audit_events disable trigger user;");
      const { rows: [e] } = await pool.query("update audit_events set summary = summary || ' (edited)' where org_id = $1 and chain_index = 2 returning seq::text", [admin.orgId]);
      await pool.query("alter table audit_events enable trigger user; commit;");
      const r = await exportAuditLog(admin, { from: "2000-01-01", to: today, format: "json" });
      const j = JSON.parse(r.body);
      expect(j.chainCheck).toMatchObject({ ok: false, firstBreak: 2, reason: "event content does not match its hash" });
      expect(j.rangeCheck).toMatchObject({ ok: false, contentMismatches: 1, firstProblemSeq: e.seq });
    } finally { await pool.end(); }
  });
});
