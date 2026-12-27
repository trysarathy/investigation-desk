/**
 * v1 phase 4: the Auditor role against PostgreSQL 16. Read-only, scoped to a period (whole months) and optionally to
 * entities, time-limited, audited; enforced by the server AND by row-level security with the services bypassed.
 * Negative tests: other periods, other entities, every other service, every write, an expired or revoked grant.
 * Fictional people and data only (the Straits seed). Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, enrolTestTotp, ownerDb, PASSWORD, resetAndSeed, signInWithMfa } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createUser, grantAuditor, grantMembership, revokeAuditor } from "../../src/server/admin";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { listMerchantPayments, monthEnd, runReconciliation } from "../../src/server/merchant";
import { evidencePack, journalExport } from "../../src/server/merchant-ui";
import { auditorAccessCsv, monthEndPack } from "../../src/server/exports";
import { GET as auditorAccessCsvGET } from "../../src/app/api/control/merchant/exports/auditor-access/route";
import { AUDITOR_ACCESS_CSV_HEADER } from "../../src/lib/clearline/merchant/auditor-access";
import { postingRulesStatus } from "../../src/server/posting-rules";
import { auditorEvidencePack, auditorPaymentsCsv, auditorView } from "../../src/server/auditor";
import { auditorAccess, auditorMembers, auditorPeriod, grantAuditorMonths, revokeAuditorGrant } from "../../src/server/org-admin";
import { RequestRefused } from "../../src/server/errors";
import { GET as auditGET } from "../../src/app/api/control/audit/evidence/route";
import { GET as auditPaymentsGET } from "../../src/app/api/control/audit/payments/route";
import { GET as evidenceGET } from "../../src/app/api/control/merchant/evidence/route";

const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const SLUG = MERCHANT_SEED_ORGS.sg.slug;
const NOV = "auditor.nov@audit-firm.example", SCOPED = "auditor.sg01@audit-firm.example", OCT = "auditor.oct@audit-firm.example", EXPIRED = "auditor.old@audit-firm.example";
const in7days = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const users: Record<string, string> = {};
let n = 0;
const key = () => `aud-key-${++n}-${Date.now()}`;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: users[email], name: email, email }, SLUG);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = async (email: string, q: ReturnType<typeof sql>) => (await withTenant({ userId: users[email], orgId: seed.orgs.sg }, (tx) => tx.execute(q))).rows as Record<string, unknown>[];
const count = async (email: string, table: string) => Number((await as(email, sql.raw(`select count(*)::int as n from ${table}`)))[0].n);
async function refused(p: Promise<unknown>, status: number) {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(AccessDenied); expect((e as AccessDenied).status).toBe(status); return; }
  throw new Error(`expected ${status}`);
}
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
/** Orders of the November period as the owner sees them: invoices issued in November in the entity's own calendar. */
const novOrders = async (entity?: string) => (await rows(sql`select i.order_id from invoices i join merchant_entities e on e.org_id = i.org_id and e.id = i.entity_id
  where i.org_id = ${seed.orgs.sg} and to_char((i.issued_at at time zone 'UTC') + make_interval(mins => e.utc_offset_minutes), 'YYYY-MM') = '2026-11'
  ${entity ? sql`and i.entity_id = ${entity}` : sql``} order by 1`)).map((r) => String(r.order_id));

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const u of MERCHANT_SEED_USERS) users[u.email] = seed.users[u.email];
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) await runReconciliation(await ctx("ops@straits-demo.example"), e, key());
  for (const email of [NOV, SCOPED, OCT, EXPIRED]) {
    users[email] = await createUser(ownerDb(), { email, name: `${email.split("@")[0]} (fictional)`, password: PASSWORD });
    await enrolTestTotp(users[email]);
  }
  await grantAuditor(ownerDb(), { orgSlug: SLUG, email: NOV, from: "2026-11", to: "2026-11", expiresAt: in7days(), grantedBy: "admin@straits-demo.example" });
  await grantAuditor(ownerDb(), { orgSlug: SLUG, email: SCOPED, from: "2026-11", to: "2026-11", expiresAt: in7days(), grantedBy: "admin@straits-demo.example", entities: ["ENT-SG-01"] });
  await grantAuditor(ownerDb(), { orgSlug: SLUG, email: OCT, from: "2026-10", to: "2026-10", expiresAt: in7days(), grantedBy: "admin@straits-demo.example" });
  // an expired grant: made ten days ago, ended yesterday (the owner writes it as the provisioning path would have)
  await grantMembership(ownerDb(), { orgSlug: SLUG, email: EXPIRED, role: "auditor" });
  await ownerDb().execute(sql`insert into auditor_grants (org_id, user_id, period_start, period_end, expires_at, granted_by, created_at)
    values (${seed.orgs.sg}, ${users[EXPIRED]}, '2026-11-01', '2026-11-30', now() - interval '1 day', 'test', now() - interval '10 days')`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("the server", () => {
  it("an Auditor's context carries its grant; it lists exactly the period's payments of its entities", async () => {
    const c = await ctx(NOV);
    expect(c.audit).toMatchObject({ periodStart: "2026-11-01", periodEnd: "2026-11-30", months: ["2026-11"] });
    const v = await auditorView(c);
    const nov = await novOrders();
    expect(v.payments.length).toBeGreaterThan(0);
    expect(v.payments.every((p) => nov.includes(p.orderId) && p.months.includes("2026-11"))).toBe(true);
    const s = await auditorView(await ctx(SCOPED));
    expect(s.entities.map((e) => e.id)).toEqual(["ENT-SG-01"]);
    expect(s.payments.every((p) => p.entityId === "ENT-SG-01")).toBe(true);
    expect((await auditorView(await ctx(OCT))).payments).toEqual([]);
  });

  it("downloads evidence packs of its period, per payment and per entity-month, each audited with the grant", async () => {
    const c = await ctx(NOV);
    const order = (await auditorView(c)).payments[0].orderId;
    const before = (await rows(sql`select count(*)::int as n from audit_events where action = 'auditor_evidence_pack_downloaded'`))[0].n as number;
    const one = await auditorEvidencePack(c, { kind: "payment", orderId: order }, "json");
    expect(JSON.parse(String(one.body)).payments.map((p: { orderId: string }) => p.orderId)).toEqual([order]);
    const month = await auditorEvidencePack(c, { kind: "month", entityId: "ENT-SG-01", month: "2026-11" }, "pdf");
    expect(Buffer.from(month.body as Uint8Array).subarray(0, 5).toString()).toBe("%PDF-");
    const audits = await rows(sql`select actor_user_id, details from audit_events where action = 'auditor_evidence_pack_downloaded' order by seq`);
    expect(audits.length).toBe(before + 2);
    for (const a of audits.slice(before)) { expect(a.actor_user_id).toBe(users[NOV]); expect((a.details as { grantId: string }).grantId).toBe(c.audit!.grantId); }
  });

  it("cannot see another period, another entity, or a payment outside its period (not found)", async () => {
    const c = await ctx(NOV);
    await refused(auditorEvidencePack(c, { kind: "month", entityId: "ENT-SG-01", month: "2026-10" }, "json"), 404);
    await refused(auditorEvidencePack(c, { kind: "month", entityId: "ENT-SG-01", month: "2026-12" }, "json"), 404);
    const dec = (await rows(sql`select order_id from invoices where org_id = ${seed.orgs.sg} and order_id not in (${sql.join((await novOrders()).map((o) => sql`${o}`), sql`, `)}) limit 1`))[0];
    if (dec) await refused(auditorEvidencePack(c, { kind: "payment", orderId: String(dec.order_id) }, "json"), 404);
    const nov = (await novOrders("ENT-SG-01"))[0];
    await refused(auditorEvidencePack(await ctx(OCT), { kind: "payment", orderId: nov }, "json"), 404);
    const other = (await novOrders("ENT-SG-02"))[0];
    await refused(auditorEvidencePack(await ctx(SCOPED), { kind: "payment", orderId: other }, "json"), 404);
    await refused(auditorEvidencePack(await ctx(SCOPED), { kind: "month", entityId: "ENT-SG-02", month: "2026-11" }, "json"), 404);
  });

  it("every other service refuses the role (403): payments, month-end, exports, the merchant evidence pack, posting rules", async () => {
    const c = await ctx(NOV);
    await refused(listMerchantPayments(c), 403);
    await refused(monthEnd(c, "ENT-SG-01", "2026-11"), 403);
    await refused(monthEndPack(c, "ENT-SG-01", "2026-11"), 403);
    await refused(journalExport(c, "ENT-SG-01", "2026-11", "csv"), 403);
    await refused(evidencePack(c, { kind: "month", entityId: "ENT-SG-01", month: "2026-11" }, "json"), 403);
    await refused(postingRulesStatus(c), 403);
  });

  it("time-limited: an expired grant, and a revoked one, give no access at all", async () => {
    await refused(ctx(EXPIRED), 403);
    const tmp = "auditor.tmp@audit-firm.example";
    users[tmp] = await createUser(ownerDb(), { email: tmp, name: "tmp (fictional)", password: PASSWORD });
    await grantAuditor(ownerDb(), { orgSlug: SLUG, email: tmp, from: "2026-11", to: "2026-11", expiresAt: in7days(), grantedBy: "test" });
    expect((await ctx(tmp)).audit).toBeDefined();
    expect(await revokeAuditor(ownerDb(), { orgSlug: SLUG, email: tmp })).toEqual({ grantsRevoked: 1 });
    await refused(ctx(tmp), 403); // no active membership left anywhere
  });

  it("a grant is limited by the database too: whole months, at most twelve, at most 90 days; never edited", async () => {
    const ins = (start: string, end: string, expires: string) => ownerDb().execute(sql`insert into auditor_grants (org_id, user_id, period_start, period_end, expires_at, granted_by)
      values (${seed.orgs.sg}, ${users[NOV]}, ${start}, ${end}, now() + ${expires}::interval, 'test')`);
    await dbRefuses(ins("2026-11-02", "2026-11-30", "1 day"), /auditor_grants_period_chk/);
    await dbRefuses(ins("2026-01-01", "2027-01-31", "1 day"), /auditor_grants_period_chk/);
    await dbRefuses(ins("2026-11-01", "2026-11-30", "91 days"), /auditor_grants_expiry_chk/);
    await dbRefuses(ownerDb().execute(sql`update auditor_grants set period_end = '2026-12-31' where user_id = ${users[NOV]}`), /never changed/);
    await dbRefuses(grantAuditor(ownerDb(), { orgSlug: SLUG, email: "finance@straits-demo.example", from: "2026-11", to: "2026-11", expiresAt: in7days(), grantedBy: "test" }), /already holds the finance role/);
  });
});

describe("the database, with the services bypassed", () => {
  it("dated rows: only the period's invoices, transfers, batches, bank lines and journals; dependent rows follow", async () => {
    const nov = await novOrders();
    expect((await as(NOV, sql`select order_id from invoices order by 1`)).map((r) => String(r.order_id))).toEqual(nov);
    expect((await as(SCOPED, sql`select order_id from invoices order by 1`)).map((r) => String(r.order_id))).toEqual(await novOrders("ENT-SG-01"));
    const mr = (await as(NOV, sql`select order_id from match_records order by 1`)).map((r) => String(r.order_id));
    expect(mr.every((o) => nov.includes(o))).toBe(true);
    expect((await as(NOV, sql`select count(*)::int as n from chain_transfers where to_char(block_time, 'YYYY-MM') not in ('2026-10', '2026-11', '2026-12')`))[0].n).toBe(0);
    expect((await as(NOV, sql`select count(*)::int as n from merchant_journal_proposals where evidence_refs->>'entryDate' not like '2026-11-%'`))[0].n).toBe(0);
    expect((await as(NOV, sql`select count(*)::int as n from bank_lines where value_date not like '2026-11-%'`))[0].n).toBe(0);
    for (const tb of ["invoices", "match_records", "chain_transfers", "settlement_batches", "bank_lines", "differences", "merchant_journal_proposals", "recon_exceptions"]) expect(await count(OCT, tb), `${tb} for another period`).toBe(0);
    for (const tb of ["invoices", "match_records", "chain_transfers", "merchant_entities", "organization_memberships", "audit_events"]) expect(await count(EXPIRED, tb), `${tb} for an expired grant`).toBe(0);
  });

  it("tables outside an evidence pack are hidden entirely", async () => {
    for (const tb of ["uploads", "ledger_invoices", "fiat_rates", "merchant_policy", "notifications", "reconciliation_runs", "posting_rules_signatures", "idempotency_records", "bank_accounts", "org_security_settings", "fx_rates"]) {
      expect(await count(NOV, tb), tb).toBe(0);
    }
    // the same tables are not empty for Finance (the predicate is about the role, not the data)
    expect(Number((await withTenant({ userId: users["finance@straits-demo.example"], orgId: seed.orgs.sg }, (tx) => tx.execute(sql`select count(*)::int as n from uploads`))).rows[0].n)).toBeGreaterThanOrEqual(0);
    expect(Number((await withTenant({ userId: users["finance@straits-demo.example"], orgId: seed.orgs.sg }, (tx) => tx.execute(sql`select count(*)::int as n from merchant_policy`))).rows[0].n)).toBeGreaterThan(0);
  });

  it("writes nothing: inserts are refused, updates and deletes change no row; only its own audit rows are accepted", async () => {
    await dbRefuses(as(NOV, sql`insert into recon_exception_notes (org_id, exception_id, kind, body, author_user_id) select org_id, id, 'note', 'x', ${users[NOV]} from recon_exceptions limit 1`), /row-level security/);
    await dbRefuses(as(NOV, sql`insert into audit_events (org_id, source, actor_user_id, action, summary, at) values (${seed.orgs.sg}, 'server', ${users["finance@straits-demo.example"]}, 'forged', 'x', now())`), /row-level security/);
    expect((await withTenant({ userId: users[NOV], orgId: seed.orgs.sg }, (tx) => tx.execute(sql`update match_records set decision = decision`))).rowCount).toBe(0);
    // upload_rows is the one organisation table the app may delete from (retention): an Auditor deletes nothing
    expect((await withTenant({ userId: users[NOV], orgId: seed.orgs.sg }, (tx) => tx.execute(sql`delete from upload_rows`))).rowCount).toBe(0);
    await as(NOV, sql`insert into audit_events (org_id, source, actor_user_id, action, summary, at) values (${seed.orgs.sg}, 'server', ${users[NOV]}, 'auditor_test', 'own row', now())`);
  });

  it("wave 2 (0086): no auditor_read policy plans a parent table inline (each predicate is a function, called only for an Auditor)", async () => {
    const inline = await rows(sql`select tablename from pg_policies where policyname = 'auditor_read' and (qual ilike '%exists%' or qual ilike '%from %')`);
    expect(inline).toEqual([]);
    expect(Number((await rows(sql`select count(*)::int as n from pg_policies where policyname = 'auditor_read' and qual like '%auditor_sees_%'`))[0].n)).toBe(22);
  });

  it("every organisation table with row-level security carries the auditor policies (a new table cannot be forgotten silently)", async () => {
    const missing = await rows(sql`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p') and not c.relispartition and c.relrowsecurity and c.relname <> 'organizations'
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname in ('org_id','merchant_org_id','provider_org_id') and not a.attisdropped)
        and (select count(*) from pg_policy p where p.polrelid = c.oid and p.polname in ('auditor_read','auditor_no_insert','auditor_no_update','auditor_no_delete')) <> 4`);
    expect(missing).toEqual([]);
  });
});

describe("route handlers with a real session (MFA required for the role)", () => {
  it("the Auditor downloads its period's pack; another month is 404; the merchant evidence route is 403", async () => {
    const cookie = `${await signInWithMfa(NOV, PASSWORD, "198.51.100.97")}; clearline_org=${SLUG}`;
    const order = (await auditorView(await ctx(NOV))).payments[0].orderId;
    const ok = await auditGET(new Request(`${ORIGIN}/api/control/audit/evidence?order=${order}&format=pdf`, { headers: { cookie } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toMatch(/clearline-audit-evidence-/);
    await ok.arrayBuffer();
    expect((await auditGET(new Request(`${ORIGIN}/api/control/audit/evidence?entity=ENT-SG-01&month=2026-10&format=csv`, { headers: { cookie } }))).status).toBe(404);
    expect((await evidenceGET(new Request(`${ORIGIN}/api/control/merchant/evidence?order=${order}&format=json`, { headers: { cookie } }))).status).toBe(403);
    const fin = `${await signInWithMfa("finance@straits-demo.example", PASSWORD, "198.51.100.98")}; clearline_org=${SLUG}`;
    expect((await auditGET(new Request(`${ORIGIN}/api/control/audit/evidence?order=${order}&format=json`, { headers: { cookie: fin } }))).status).toBe(403);
  });
});

describe("Step 9: Auditor access on the Evidence page (read only)", () => {
  it("an unscoped Admin sees every grant with its months and state; other roles see nothing", async () => {
    const rowsSeen = (await auditorAccess(await ctx("admin@straits-demo.example")))!;
    expect(rowsSeen.map((r) => r.who.replace(/^.*<|>$/g, ""))).toEqual(expect.arrayContaining([EXPIRED, NOV, OCT, SCOPED]));
    const owned = (await rows(sql`select count(*)::int as n from auditor_grants where org_id = ${seed.orgs.sg}`))[0].n;
    expect(rowsSeen.length).toBe(owned); // every grant of the organisation, as the owner counts them
    const byEmail = (e: string) => rowsSeen.find((r) => r.who.includes(e))!;
    expect(byEmail(NOV)).toMatchObject({ months: "2026-11", state: "active" });
    expect(byEmail(OCT)).toMatchObject({ months: "2026-10", state: "active" });
    expect(byEmail(EXPIRED).state).not.toBe("active");
    expect(rowsSeen.findIndex((r) => r.state !== "active")).toBeGreaterThanOrEqual(rowsSeen.filter((r) => r.state === "active").length);
    for (const email of ["finance@straits-demo.example", "approver@straits-demo.example", "ops@straits-demo.example"]) expect(await auditorAccess(await ctx(email))).toBeNull();
  });
});

describe("B255: Evidence > Auditor access Export CSV", () => {
  it("an unscoped Admin downloads every grant of the organisation, as the page lists it; the export is audited and changes nothing", async () => {
    const admin = await ctx("admin@straits-demo.example");
    const now = new Date();
    const before = await rows(sql`select id, expires_at, revoked_at from auditor_grants where org_id = ${seed.orgs.sg} order by id`);
    const r = await auditorAccessCsv(admin, now);
    const [head, ...lines] = r.body.trimEnd().split("\r\n");
    expect(head).toBe(AUDITOR_ACCESS_CSV_HEADER.join(","));
    expect(lines.length).toBe(before.length);
    const page = (await auditorAccess(admin, now))!;
    expect(lines.map((l) => l.split(",").at(-1))).toEqual(page.map((p) => p.grantId)); // same order as the screen
    const nov = lines.find((l) => l.includes(NOV))!.split(",");
    expect(nov.slice(2, 5)).toEqual(["2026-11", "2026-11", "Active"]);
    expect(lines.find((l) => l.includes(EXPIRED))!.split(",")[4]).toBe("Ended");
    expect(r.body).not.toContain("straits-demo.example,"); // only auditors, no member of another role
    expect(r.fileName).toMatch(new RegExp(`^clearline-auditor-access-${SLUG}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${seed.orgs.sg} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "auditor_access", counts: { rows: before.length }, sha256: r.sha256 });
    expect((await auditorAccessCsv(admin, now)).sha256).toBe(r.sha256);
    expect(await rows(sql`select id, expires_at, revoked_at from auditor_grants where org_id = ${seed.orgs.sg} order by id`)).toEqual(before);
  });
  it("Finance, an Approver, Ops, an Auditor and an Admin limited to some entities are refused; the route needs a session", async () => {
    for (const email of ["finance@straits-demo.example", "approver@straits-demo.example", "ops@straits-demo.example", NOV]) await refused(auditorAccessCsv(await ctx(email)), 403);
    await refused(auditorAccessCsv({ ...(await ctx("admin@straits-demo.example")), entityScope: ["ENT-SG-01"] }), 403);
    expect([401, 403]).toContain((await auditorAccessCsvGET(new Request(`${ORIGIN}/api/control/merchant/exports/auditor-access`))).status);
    await enrolTestTotp(users["admin@straits-demo.example"]); // an Admin needs a second factor to use any route
    const cookie = `${await signInWithMfa("admin@straits-demo.example", PASSWORD, "198.51.100.97")}; clearline_org=${SLUG}`;
    const res = await auditorAccessCsvGET(new Request(`${ORIGIN}/api/control/merchant/exports/auditor-access`, { headers: { cookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="clearline-auditor-access-/);
    expect((await res.text()).startsWith(AUDITOR_ACCESS_CSV_HEADER.join(","))).toBe(true);
  });
});

describe("Step 9: an Admin ends an Auditor's access from the Evidence page (drizzle/0113)", () => {
  const ADMIN = "admin@straits-demo.example";
  const grantOf = async (email: string, org = seed.orgs.sg) => String((await rows(sql`select id from auditor_grants where org_id = ${org} and user_id = ${users[email]} order by created_at desc limit 1`))[0].id);

  it("only an unscoped Admin: other roles are refused by the server (403) and by the database", async () => {
    const g = await grantOf(OCT);
    for (const email of ["finance@straits-demo.example", "approver@straits-demo.example", "ops@straits-demo.example"]) await refused(revokeAuditorGrant(await ctx(email), g, key()), 403);
    await refused(revokeAuditorGrant(await ctx(NOV), g, key()), 403);
    await dbRefuses(as("finance@straits-demo.example", sql`select app_revoke_auditor_grant(${g}::uuid)`), /only an Admin/);
    // the app role still has no direct write on the table, Admin included
    await dbRefuses(as(ADMIN, sql`update auditor_grants set revoked_at = now() where id = ${g}`), /permission denied/);
    expect((await rows(sql`select revoked_at from auditor_grants where id = ${g}`))[0].revoked_at).toBeNull();
  });

  it("another organisation's grant, an unknown id and a malformed id are all 'not found'; nothing changes", async () => {
    const other = "auditor.ae@audit-firm.example";
    users[other] = await createUser(ownerDb(), { email: other, name: "ae auditor (fictional)", password: PASSWORD });
    await grantAuditor(ownerDb(), { orgSlug: MERCHANT_SEED_ORGS.ae.slug, email: other, from: "2026-11", to: "2026-11", expiresAt: in7days(), grantedBy: "test" });
    const aeGrant = await grantOf(other, seed.orgs.ae);
    const admin = await ctx(ADMIN);
    await refused(revokeAuditorGrant(admin, aeGrant, key()), 404);
    await refused(revokeAuditorGrant(admin, "00000000-0000-4000-8000-000000000000", key()), 404);
    await refused(revokeAuditorGrant(admin, "not-a-uuid", key()), 404);
    expect((await rows(sql`select revoked_at from auditor_grants where id = ${aeGrant}`))[0].revoked_at).toBeNull();
  });

  it("the Admin ends it: revoked once, audited with the grant id, the Auditor is refused from its next request, a second end is 'not found'", async () => {
    const g = await grantOf(OCT);
    expect((await ctx(OCT)).audit).toBeDefined();
    const r = await revokeAuditorGrant(await ctx(ADMIN), g, key());
    expect(r.body).toEqual({ grantId: g, revoked: true });
    expect((await rows(sql`select revoked_at from auditor_grants where id = ${g}`))[0].revoked_at).not.toBeNull();
    const audit = await rows(sql`select actor_user_id, entity_id from audit_events where action = 'auditor_grant_revoked' and entity_id = ${g}`);
    expect(audit).toEqual([{ actor_user_id: users[ADMIN], entity_id: g }]);
    await refused(ctx(OCT), 403);
    expect((await auditorAccess(await ctx(ADMIN)))!.find((a) => a.grantId === g)!.state).toBe("revoked");
    await refused(revokeAuditorGrant(await ctx(ADMIN), g, key()), 404);
    // the other Auditors keep their access
    expect((await ctx(NOV)).audit).toBeDefined();
  });
});

describe("Step 9: an Admin gives an existing Auditor more months from the Evidence page (drizzle/0115)", () => {
  const ADMIN = "admin@straits-demo.example";
  async function refusedInput(p: Promise<unknown>, re: RegExp) {
    try { await p; } catch (e) { expect(e).toBeInstanceOf(RequestRefused); expect((e as RequestRefused).status).toBe(422); expect((e as Error).message).toMatch(re); return; }
    throw new Error("expected 422");
  }

  it("the period is whole months, first to last day, at most twelve", () => {
    expect(auditorPeriod("2026-11", "2026-11")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(auditorPeriod("2026-02", "2026-02")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(auditorPeriod("2026-01", "2026-12")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(auditorPeriod("2026-01", "2027-01")).toEqual({ error: "An auditor gets at most twelve months at a time." });
    expect(auditorPeriod("2026-11", "2026-10")).toEqual({ error: "The last month is before the first month." });
  });

  it("only an unscoped Admin: other roles are refused by the server (403) and by the database; the form's list is the Admin's only", async () => {
    const input = { userId: users[EXPIRED], from: "2026-11", to: "2026-11", days: 7 };
    for (const email of ["finance@straits-demo.example", "approver@straits-demo.example", "ops@straits-demo.example"]) {
      await refused(grantAuditorMonths(await ctx(email), input, key()), 403);
      expect(await auditorMembers(await ctx(email))).toBeNull();
    }
    await dbRefuses(as("finance@straits-demo.example", sql`select app_grant_auditor_months(${users[EXPIRED]}, '2026-11-01'::date, '2026-11-30'::date, now() + interval '1 day')`), /only an Admin/);
    // the app role still has no direct write on the table, Admin included
    await dbRefuses(as(ADMIN, sql`insert into auditor_grants (org_id, user_id, period_start, period_end, expires_at, granted_by) values (${seed.orgs.sg}, ${users[EXPIRED]}, '2026-11-01', '2026-11-30', now() + interval '1 day', 'x')`), /permission denied/);
    expect((await auditorMembers(await ctx(ADMIN)))!.map((a) => a.userId)).toContain(users[EXPIRED]);
  });

  it("someone who is not an Auditor of this organisation is 'not found' (a member with another role, another organisation's Auditor, an unknown id)", async () => {
    const admin = await ctx(ADMIN);
    for (const userId of [users["finance@straits-demo.example"], users["auditor.ae@audit-firm.example"], "no-such-user"]) {
      await refused(grantAuditorMonths(admin, { userId, from: "2026-11", to: "2026-11", days: 7 }, key()), 404);
    }
    expect((await rows(sql`select count(*)::int as n from auditor_grants where granted_by like 'admin:%'`))[0].n).toBe(0);
  });

  it("bad months or days are refused with a plain sentence; nothing is written", async () => {
    const admin = await ctx(ADMIN);
    await refusedInput(grantAuditorMonths(admin, { userId: users[EXPIRED], from: "2026-11", to: "2026-10", days: 7 }, key()), /before the first month/);
    await refusedInput(grantAuditorMonths(admin, { userId: users[EXPIRED], from: "2025-11", to: "2026-11", days: 7 }, key()), /twelve months/);
    await refusedInput(grantAuditorMonths(admin, { userId: users[EXPIRED], from: "2026-11", to: "2026-11", days: 91 }, key()), /1 to 90 days/);
    await refusedInput(grantAuditorMonths(admin, { userId: users[EXPIRED], from: "Nov", to: "2026-11", days: 7 }, key()), /month/);
    expect((await rows(sql`select count(*)::int as n from auditor_grants where granted_by like 'admin:%'`))[0].n).toBe(0);
  });

  it("the Admin gives an Auditor whose access had ended one more month: one grant, recorded as the Admin's, audited; the Auditor sees that month again", async () => {
    await refused(ctx(EXPIRED), 403);
    const k = key();
    const r = await grantAuditorMonths(await ctx(ADMIN), { userId: users[EXPIRED], from: "2026-11", to: "2026-11", days: 7 }, k);
    expect(r.status).toBe(201);
    const g = await rows(sql`select period_start::text as s, period_end::text as e, granted_by, expires_at > now() + interval '6 days' and expires_at <= now() + interval '7 days' as week from auditor_grants where id = ${r.body.grantId}`);
    expect(g).toEqual([{ s: "2026-11-01", e: "2026-11-30", granted_by: `admin:${users[ADMIN]}`, week: true }]);
    const audit = await rows(sql`select actor_user_id, entity_id from audit_events where action = 'auditor_granted' and entity_id = ${r.body.grantId}`);
    expect(audit).toEqual([{ actor_user_id: users[ADMIN], entity_id: r.body.grantId }]);
    expect((await ctx(EXPIRED)).audit).toMatchObject({ months: ["2026-11"] });
    // the same request again (same key) does not make a second grant
    await grantAuditorMonths(await ctx(ADMIN), { userId: users[EXPIRED], from: "2026-11", to: "2026-11", days: 7 }, k);
    expect((await rows(sql`select count(*)::int as n from auditor_grants where granted_by like 'admin:%'`))[0].n).toBe(1);
    expect((await auditorAccess(await ctx(ADMIN)))!.find((a) => a.grantId === r.body.grantId)!.state).toBe("active");
  });
});

describe("Audit > Payments in the period: Export CSV (B152)", () => {
  it("holds exactly the page's payments, in its order, for the grant's period and entities, and is audited with the grant", async () => {
    for (const email of [NOV, SCOPED]) {
      const c = await ctx(email);
      const v = await auditorView(c);
      const r = await auditorPaymentsCsv(c);
      const lines = r.body.trimEnd().split("\r\n");
      expect(lines[0]).toBe("payment,entity,months_in_period,decision,bank_evidence,settled");
      expect(r.rows).toBe(v.payments.length);
      expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(v.payments.map((x) => x.orderId));
      expect(lines.slice(1).every((l) => l.split(",")[2] === "2026-11")).toBe(true);
      const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${seed.orgs.sg} and action = 'auditor_period_exported' order by seq desc limit 1`);
      expect(rec.actor_user_id).toBe(users[email]);
      expect(rec.details).toMatchObject({ grantId: c.audit!.grantId, format: "csv", counts: { rows: v.payments.length }, sha256: r.sha256 });
    }
    const scoped = (await auditorPaymentsCsv(await ctx(SCOPED))).body.trimEnd().split("\r\n").slice(1);
    expect(scoped.length).toBeGreaterThan(0);
    expect(scoped.every((l) => l.split(",")[1] === "ENT-SG-01")).toBe(true);
  });
  it("every other role is refused (403); an expired grant gives nothing; the route needs a session and refuses Finance", async () => {
    for (const email of ["finance@straits-demo.example", "admin@straits-demo.example", "ops@straits-demo.example"]) await refused(auditorPaymentsCsv(await ctx(email)), 403);
    const nov = await ctx(NOV);
    await refused(auditorPaymentsCsv({ ...nov, audit: { ...nov.audit!, expiresAt: new Date(Date.now() - 1000).toISOString() } }), 403);
    expect([401, 403]).toContain((await auditPaymentsGET(new Request(`${ORIGIN}/api/control/audit/payments`))).status);
    const cookie = `${await signInWithMfa(NOV, PASSWORD, "198.51.100.95")}; clearline_org=${SLUG}`;
    const ok = await auditPaymentsGET(new Request(`${ORIGIN}/api/control/audit/payments`, { headers: { cookie } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toMatch(/clearline-audit-payments-.+\.csv/);
    expect((await ok.text()).startsWith("payment,entity,months_in_period,decision,bank_evidence,settled\r\n")).toBe(true);
    const fin = `${await signInWithMfa("finance@straits-demo.example", PASSWORD, "198.51.100.94")}; clearline_org=${SLUG}`;
    expect((await auditPaymentsGET(new Request(`${ORIGIN}/api/control/audit/payments`, { headers: { cookie: fin } }))).status).toBe(403);
  });
});
