/**
 * v1/self-serve part B against PostgreSQL 16: SELF-SERVE workspace limits, suspension, deletion and the inactivity
 * clean-up. Self-serve organisations are made here directly (organizations + memberships + self_serve_orgs; the sign-up
 * flow is another branch). Proves:
 *   - each limit (uploads, payment rows, members with pending invitations) at the database for every write path, and
 *     the plain message and HTTP status the server answers with; organisations without a self_serve_orgs row have no
 *     limits;
 *   - members read only their own organisation's row and usage (RLS); the bookkeeping tables are closed to the runtime;
 *   - raising limits, suspending and deleting: platform operators only (anyone else, and the runtime login: refused),
 *     each audited; suspended: reads work, every write is refused; deleted: unusable, then erased with its audit record;
 *   - inactivity: the warning at 30 days (once, emailed to the Admins when email is configured), activity clears it,
 *     deletion at 45 days (never sooner than 15 days after the warning), the audit record kept; idempotent; dry run;
 *   - the clean-up NEVER touches an invited, console-created or sample organisation, even with years-old activity;
 *   - the operator's daily sign-up and active-workspace counts.
 * Fictional organisations and people only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetBlank, signInWithMfa } from "./harness";
import { addTestBankAccount, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import * as t from "../../src/server/db/schema";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase, withProvisioning } from "../../src/server/db/provisioning";
import { createOrganization, createUser, grantMembership } from "../../src/server/admin";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { createOrganizationAndInvite } from "../../src/server/onboarding/platform";
import { invitePerson } from "../../src/server/onboarding/batch";
import { inviteMemberByLink } from "../../src/server/onboarding/members";
import { resolveTenant, withTenant, type Principal, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { errorResponse } from "../../src/server/http";
import { signupsDailyCsv } from "../../src/server/self-serve/daily-csv";
import { createUpload, decideUpload, listUploads, setRetentionDays, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant/config";
import { DEFAULT_LIMITS, MB, warningText, deletionDue } from "../../src/lib/clearline/self-serve/limits";
import { activityNote, noteActivity, resetActivityThrottleForTests, selfServeWorkspace, workspaceRefusal } from "../../src/server/self-serve/workspace";
import { deleteSelfServeOrg, selfServeDaily, selfServeOrgs, setSelfServeLimits, setSelfServeSuspended, signupsSectionShown } from "../../src/server/self-serve/platform";
import { runSelfServeCleanup } from "../../src/server/self-serve/cleanup";
import type { EmailMessage, EmailSender } from "../../src/server/email";
import { POST as selfServePOST } from "../../src/app/api/control/platform/self-serve/[action]/route";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
const ORIGIN = process.env.CLEARLINE_ORIGIN!;
const DAY = 86_400_000;

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const num = async (q: ReturnType<typeof sql>) => Number((await rows(q))[0].n);
async function refused(p: Promise<unknown>, re: RegExp, what?: string): Promise<unknown> {
  try { await p; } catch (e) {
    const err = e as Error & { cause?: Error; status?: number; code?: string };
    expect(`${err.status ?? ""} ${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`, what).toMatch(new RegExp(re.source, "i"));
    return e;
  }
  throw new Error(`expected a refusal ${re}${what ? ` (${what})` : ""}`);
}
let n = 0;
const key = () => `ssb-key-${++n}-${Date.now()}`;

interface SelfServe { orgId: string; slug: string; name: string; ownerId: string; ownerEmail: string; admin: TenantContext; fin: TenantContext }
async function makeSelfServe(code: string, opts: { lastActiveDaysAgo?: number; country?: string } = {}): Promise<SelfServe> {
  const db = ownerDb();
  const slug = `ss-${code}`, name = `Self-serve ${code} (fictional)`;
  const orgId = await createOrganization(db, { slug, name, seed: "empty", dataMode: "live" });
  const p = defaultPolicyFor("SGD");
  await db.insert(t.merchantEntities).values({ orgId, id: sc.SG.entityId, name: "Singapore entity (fictional)", functionalCurrency: "SGD", ledger: "xero", timezone: "Asia/Singapore", utcOffsetMinutes: 480 });
  await db.insert(t.merchantPolicy).values({ orgId, entityId: sc.SG.entityId, toleranceBps: p.tolerancePct, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine,
    writeoffThresholdMinor: p.writeoffThresholdMinor, approverRoles: ["approver"], allowImportedBankLinesAsVerified: false, senderFeeBoundBaseUnits: p.senderFeeBoundBaseUnits.toString() });
  await addTestBankAccount(db, orgId, sc.SG.entityId, "SGD");
  const ownerEmail = `owner@${slug}.example`;
  const ownerId = await createUser(db, { email: ownerEmail, name: `Owner ${code} (fictional)`, password: PASSWORD });
  await grantMembership(db, { orgSlug: slug, email: ownerEmail, role: "admin" });
  await db.execute(sql`insert into self_serve_orgs (org_id, owner_user_id, country, base_currency, last_active_at)
    values (${orgId}, ${ownerId}, ${opts.country ?? "SG"}, 'SGD', now() - make_interval(days => ${opts.lastActiveDaysAgo ?? 0}))`);
  const admin = await resolveTenant({ userId: ownerId, name: `Owner ${code}`, email: ownerEmail }, slug);
  const finEmail = `finance@${slug}.example`;
  const finId = await createUser(db, { email: finEmail, name: `Finance ${code} (fictional)`, password: PASSWORD });
  await grantMembership(db, { orgSlug: slug, email: finEmail, role: "finance" });
  const fin = await resolveTenant({ userId: finId, name: `Finance ${code}`, email: finEmail }, slug);
  return { orgId, slug, name, ownerId, ownerEmail, admin, fin };
}
const setLimits = (orgId: string, l: { uploadBytes?: number; paymentRows?: number; members?: number }) => ownerDb().execute(sql`update self_serve_orgs set
  max_upload_bytes = coalesce(${l.uploadBytes ?? null}::bigint, max_upload_bytes), max_payment_rows = coalesce(${l.paymentRows ?? null}::int, max_payment_rows),
  max_members = coalesce(${l.members ?? null}::int, max_members) where org_id = ${orgId}`);
const rawUpload = (orgId: string, userId: string, bytes: number) => ownerDb().execute(sql`insert into uploads (org_id, entity_id, file_type, file_format, original_name, byte_size, content_sha256, encrypted, uploaded_by, delete_after)
  values (${orgId}, ${sc.SG.entityId}, 'orders_invoices', 'csv', 'raw.csv', ${bytes}, ${randomBytes(32).toString("hex")}, false, ${userId}, now() + interval '90 days')`);
const rawInvoices = (orgId: string, ids: string[]) => ownerDb().execute(sql`insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at)
  values ${sql.join(ids.map((id) => sql`(${orgId}, ${id}, ${sc.SG.entityId}, 100, 'SGD', 'open', now())`), sql`, `)}`);
const auditCount = (orgId: string, action: string) => num(sql`select count(*) as n from audit_events where org_id = ${orgId} and action = ${action}`);

/** Every org-scoped table's row count for one organisation, plus its organisation row and its members' user rows. */
async function footprint(orgId: string): Promise<Record<string, string>> {
  const tables = (await rows(sql`select table_name from information_schema.columns c join pg_class k on k.oid = format('public.%I', c.table_name)::regclass
    where c.table_schema = 'public' and c.column_name = 'org_id' and k.relkind in ('r', 'p') and not k.relispartition order by 1`)).map((r) => String(r.table_name));
  const out: Record<string, string> = {};
  for (const tb of tables) out[tb] = String((await rows(sql.raw(`select count(*) as n from "${tb}" where org_id = '${orgId}'`)))[0].n);
  out.organizations = JSON.stringify((await rows(sql`select name, slug, data_mode, theme from organizations where id = ${orgId}`))[0]);
  out.users = JSON.stringify(await rows(sql`select u.id, u.email, u.name from organization_memberships m join users u on u.id = m.user_id where m.org_id = ${orgId} order by u.id`));
  out.memberships = JSON.stringify(await rows(sql`select user_id, role, revoked_at from organization_memberships where org_id = ${orgId} order by user_id`));
  return out;
}

class CapturingSender implements EmailSender {
  sent: EmailMessage[] = [];
  async send(m: EmailMessage) { this.sent.push(m); }
}

let s: LiveSeed;
let operator: Principal, outsider: Principal;
let consoleOrg = "", sampleOrg = "";
let ss: SelfServe, other: SelfServe;
let shownAtStart = { unset: true, flag: false };

beforeAll(async () => {
  useTestStorage(true);
  process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
  delete process.env.CLEARLINE_EMAIL_SENDER;
  delete process.env.RESEND_API_KEY;
  resetActivityThrottleForTests();
  await resetBlank();
  const db = ownerDb();
  s = await seedLiveMerchants(db, "-ssb");
  const op = await createUser(db, { email: "operator@platform-ssb.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@platform-ssb.example");
  operator = { userId: op, name: "Operator (fictional)", email: "operator@platform-ssb.example" };
  const out = await createUser(db, { email: "outsider@platform-ssb.example", name: "Outsider (fictional)", password: PASSWORD });
  outsider = { userId: out, name: "Outsider (fictional)", email: "outsider@platform-ssb.example" };
  consoleOrg = String((await createOrganizationAndInvite(operator, { kind: "merchant", slug: "console-ssb", name: "Console org (fictional)", timezone: "UTC", adminEmail: "first@console-ssb.example" }) as { orgId?: string }).orgId
    ?? (await rows(sql`select id from organizations where slug = 'console-ssb'`))[0].id);
  sampleOrg = await createOrganization(db, { slug: "sample-ssb", name: "Sample org (fictional)", seed: "sample" });
  delete process.env.CLEARLINE_SELF_SIGNUP;
  const unset = (await signupsSectionShown(operator)).shown;
  process.env.CLEARLINE_SELF_SIGNUP = "1";
  shownAtStart = { unset, flag: (await signupsSectionShown(operator)).shown };
  delete process.env.CLEARLINE_SELF_SIGNUP;
  ss = await makeSelfServe("alpha");
  other = await makeSelfServe("beta", { country: "AE" });
}, 120_000);
afterAll(async () => {
  delete process.env.CLEARLINE_PLATFORM_CONSOLE;
  await closeProvisioningDatabase(); await closeDatabase(); await closeJobs(); await closeOwner();
});

describe("the database enforces each limit for self-serve organisations only", () => {
  it("has the write guard on every org-scoped table, and the limit triggers on the upload, payment and member tables", async () => {
    const orgTables = (await rows(sql`select c.table_name as t from information_schema.columns c join pg_class k on k.oid = format('public.%I', c.table_name)::regclass
      where c.table_schema = 'public' and c.column_name = 'org_id' and k.relkind in ('r', 'p') and not k.relispartition
        and c.table_name not in ('audit_events', 'self_serve_orgs', 'self_serve_activity_days', 'self_serve_erasures')`)).map((r) => String(r.t));
    const guarded = new Set((await rows(sql`select c.relname as t from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname like '%self_serve_writable' and not g.tgisinternal`)).map((r) => String(r.t)));
    expect(orgTables.length).toBeGreaterThan(80);
    expect(orgTables.filter((x) => !guarded.has(x))).toEqual([]);
    const limits = (await rows(sql`select c.relname as t from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname like '%self_serve_limit' order by 1`)).map((r) => String(r.t));
    expect(limits).toEqual(["bank_lines", "invoices", "ledger_invoices", "org_invitations", "organization_memberships", "provider_payment_records", "settlement_batch_lines", "settlement_payment_lines", "trade_documents", "uploads"]);
  });

  it("uploads: a row past the byte limit is refused by the database, whoever writes it", async () => {
    const raw = await makeSelfServe("raw");
    await setLimits(raw.orgId, { uploadBytes: 1000 });
    await rawUpload(raw.orgId, raw.ownerId, 600);
    await refused(rawUpload(raw.orgId, raw.ownerId, 600), /workspace limit: uploads 1000/);
    await rawUpload(raw.orgId, raw.ownerId, 400);
    await refused(rawUpload(raw.orgId, raw.ownerId, 1), /workspace limit: uploads 1000/);
    // another organisation is not limited
    await rawUpload(s.orgs.a, s.users["finance@live-a.example"], 10_000_000);
    await rawUpload(s.orgs.a, s.users["finance@live-a.example"], 100_000_000);
  });

  it("uploads: the service refuses with the plain message before storing the file (409)", async () => {
    await setLimits(ss.orgId, { uploadBytes: 100 });
    const files = await num(sql`select count(*) as n from uploads where org_id = ${ss.orgId}`);
    const e = await refused(createUpload(ss.fin, { entityId: sc.SG.entityId, fileType: "orders_invoices", fileName: "orders.csv", bytes: sc.sgOrdersCsv() }, key()), /WORKSPACE_LIMIT_REACHED/);
    expect(e).toBeInstanceOf(RequestRefused);
    expect((e as RequestRefused).status).toBe(409);
    expect((e as Error).message).toMatch(/^This workspace has reached its limit of 0\.0 MB of uploads, so nothing was stored\. Delete files you no longer need, or ask Clearline to raise it: /);
    expect(await num(sql`select count(*) as n from uploads where org_id = ${ss.orgId}`)).toBe(files);
    await setLimits(ss.orgId, { uploadBytes: DEFAULT_LIMITS.uploadBytes });
  });

  it("payment rows: a statement that passes the limit is refused whole, on every payment table", async () => {
    await setLimits(ss.orgId, { paymentRows: 3 });
    await rawInvoices(ss.orgId, ["R-1", "R-2"]);
    const e = await refused(rawInvoices(ss.orgId, ["R-3", "R-4"]), /workspace limit: payment_rows 3/);
    expect(await num(sql`select count(*) as n from invoices where org_id = ${ss.orgId}`)).toBe(2);
    // the server answers in plain words with 409
    const res = errorResponse(e);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "WORKSPACE_LIMIT_REACHED", message: expect.stringMatching(/^This workspace's limit is 3 payment rows and bringing these rows in would go past it, so nothing was imported\. Contact us to raise it: /) } });
    expect(workspaceRefusal(e)?.status).toBe(409);
    await rawInvoices(ss.orgId, ["R-3"]);
    await refused(rawInvoices(ss.orgId, ["R-5"]), /workspace limit: payment_rows 3/);
    await rawInvoices(s.orgs.a, ["UNLIMITED-1", "UNLIMITED-2", "UNLIMITED-3", "UNLIMITED-4"]);
    await ownerDb().execute(sql`delete from invoices where org_id in (${ss.orgId}, ${s.orgs.a}) and (order_id like 'R-%' or order_id like 'UNLIMITED-%')`);
    await setLimits(ss.orgId, { paymentRows: DEFAULT_LIMITS.paymentRows });
  });

  it("payment rows: an import through the app (upload → confirm → normalise) is refused with the plain message, nothing imported", async () => {
    const up = await createUpload(ss.fin, { entityId: sc.SG.entityId, fileType: "orders_invoices", fileName: "orders.csv", bytes: sc.sgOrdersCsv() }, key());
    await setUploadMapping(ss.fin, up.upload.id, { mapping: sc.SG_ORDERS_MAPPING }, key());
    const v = (await validateUpload(ss.fin, up.upload.id, key())).body;
    await decideUpload(ss.fin, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
    // the file has 4 orders: room for 2 → the database refuses the statement; a full workspace → the service refuses first
    await setLimits(ss.orgId, { paymentRows: 2 });
    const e1 = await refused(normaliseUpload(ss.fin, up.upload.id, key()), /workspace limit: payment_rows 2|WORKSPACE_LIMIT_REACHED/);
    expect(workspaceRefusal(e1) ?? e1).toMatchObject({ status: 409, code: "WORKSPACE_LIMIT_REACHED" });
    expect(await num(sql`select count(*) as n from invoices where org_id = ${ss.orgId}`)).toBe(0);
    await rawInvoices(ss.orgId, ["F-1", "F-2"]);
    const e2 = await refused(normaliseUpload(ss.fin, up.upload.id, key()), /WORKSPACE_LIMIT_REACHED/);
    expect(e2).toBeInstanceOf(RequestRefused);
    expect((e2 as Error).message).toContain("limit is 2 payment rows");
    await ownerDb().execute(sql`delete from invoices where org_id = ${ss.orgId}`);
    await setLimits(ss.orgId, { paymentRows: DEFAULT_LIMITS.paymentRows });
    expect((await normaliseUpload(ss.fin, up.upload.id, key())).body.counts.created).toBeGreaterThan(0);
  });

  it("members: memberships and pending invitations count together, on the members page, the platform console and in the database", async () => {
    await setLimits(ss.orgId, { members: 4 }); // the owner, finance + 2
    await inviteMemberByLink(ss.admin, { email: "one@ss-alpha.example", role: "viewer" });
    const second = await createUser(ownerDb(), { email: "two@ss-alpha.example", name: "Two (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: ss.slug, email: "two@ss-alpha.example", role: "viewer" });
    // full: owner, finance, one more member and one pending invitation
    const page = await refused(inviteMemberByLink(ss.admin, { email: "three@ss-alpha.example", role: "viewer" }), /WORKSPACE_LIMIT_REACHED/);
    expect((page as Error).message).toMatch(/^This workspace has reached its limit of 4 members \(people with access plus pending invitations\)\. Ask Clearline to raise it: /);
    const platform = await refused(invitePerson(operator, { email: "three@ss-alpha.example", organisations: [{ orgId: ss.orgId, role: "viewer" }] }), /WORKSPACE_LIMIT_REACHED/);
    expect(platform).toBeInstanceOf(RequestRefused);
    expect((platform as RequestRefused).status).toBe(409);
    await refused(ownerDb().execute(sql`insert into org_invitations (org_id, email, role, token_sha256, invited_via, expires_at)
      values (${ss.orgId}, 'four@ss-alpha.example', 'viewer', ${randomBytes(32).toString("hex")}, 'admin', now() + interval '1 day')`), /workspace limit: members 4/);
    await createUser(ownerDb(), { email: "five@ss-alpha.example", name: "Five (fictional)", password: PASSWORD });
    await refused(grantMembership(ownerDb(), { orgSlug: ss.slug, email: "five@ss-alpha.example", role: "viewer" }), /workspace limit: members 4/);
    // a revoked invitation no longer counts
    await ownerDb().execute(sql`update org_invitations set status = 'revoked', closed_at = now() where org_id = ${ss.orgId} and email = 'one@ss-alpha.example'`);
    await inviteMemberByLink(ss.admin, { email: "three@ss-alpha.example", role: "viewer" });
    // a platform invitation to an invited or console organisation is unaffected (no self_serve_orgs row)
    await invitePerson(operator, { email: "three@ss-alpha.example", organisations: [{ orgId: s.orgs.a, role: "viewer" }, { orgId: consoleOrg, role: "viewer" }] });
    // clean up for later tests
    await ownerDb().execute(sql`update org_invitations set status = 'revoked', closed_at = now() where org_id = ${ss.orgId} and status = 'pending'`);
    await ownerDb().execute(sql`update organization_memberships set revoked_at = now() where org_id = ${ss.orgId} and user_id = ${second}`);
    await setLimits(ss.orgId, { members: DEFAULT_LIMITS.members });
  });
});

describe("what members see, and what they cannot see", () => {
  it("Settings usage is there for a self-serve organisation only", async () => {
    const w = await selfServeWorkspace(ss.admin);
    expect(w).toMatchObject({ limits: { uploadBytes: 50 * MB, paymentRows: 20_000, members: 5 }, usage: { members: 2 }, suspendedAt: null, deletedAt: null });
    expect(w!.usage.uploadBytes).toBeGreaterThan(0);
    expect(w!.usage.paymentRows).toBeGreaterThan(0);
    for (const [org, email] of [["a", "finance@live-a.example"], ["providerA", "admin@provider-a.example"]] as const) {
      expect(await selfServeWorkspace(await resolveTenant({ userId: s.users[email], name: email, email: email.replace("@", "-ssb@") }, s.slugs[org]))).toBeNull();
    }
  });

  it("RLS: a member reads only their own organisation's row and usage; the bookkeeping is closed to the runtime", async () => {
    const own = await withTenant({ userId: ss.ownerId, orgId: ss.orgId }, (tx) => tx.execute(sql`select org_id from self_serve_orgs`), { read: true });
    expect(own.rows.map((r) => r.org_id)).toEqual([ss.orgId]);
    // pretending to be in the other organisation: nothing
    const cross = await withTenant({ userId: ss.ownerId, orgId: other.orgId }, async (tx) => ({
      row: (await tx.execute(sql`select org_id from self_serve_orgs`)).rows.length,
      usage: (await tx.execute(sql`select * from self_serve_my_workspace()`)).rows.length,
    }), { read: true });
    expect(cross).toEqual({ row: 0, usage: 0 });
    for (const q of [sql`select * from self_serve_usage_of(${other.orgId}::uuid)`, sql`select * from self_serve_activity_days`, sql`select * from self_serve_erasures`,
      sql`select * from prov_selfserve_orgs()`, sql`select prov_selfserve_set_limits(${ss.orgId}::uuid, 104857600, 30000, 9)`]) {
      await refused(withTenant({ userId: ss.ownerId, orgId: ss.orgId }, (tx) => tx.execute(q)), /permission denied/);
    }
  });
});

describe("platform operators: limits, suspension, deletion", () => {
  it("only a platform operator raises limits; the change is audited in the organisation's log", async () => {
    await refused(setSelfServeLimits(outsider, { orgId: ss.orgId, uploadMb: 100, paymentRows: 30_000, members: 8 }), /not found/);
    await refused(withProvisioning({ userId: outsider.userId }, (tx) => tx.call("prov_selfserve_set_limits", [ss.orgId, 100 * MB, 30_000, 8])), /platform operator|not allowed|refused/);
    await refused(setSelfServeLimits(operator, { orgId: ss.orgId, uploadMb: 10, paymentRows: 30_000, members: 8 }), /too_small|>=|50/);
    await refused(withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_selfserve_set_limits", [ss.orgId, 10 * MB, 30_000, 8])), /uploads are 50 MB/);
    await refused(withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_selfserve_set_limits", [s.orgs.a, 100 * MB, 30_000, 8])), /not a self-serve organisation/);
    expect(await setSelfServeLimits(operator, { orgId: ss.orgId, uploadMb: "100", paymentRows: "30000", members: "8" })).toEqual({ orgId: ss.orgId, status: "limits_set" });
    const [r] = await rows(sql`select max_upload_bytes, max_payment_rows, max_members, limits_raised_by from self_serve_orgs where org_id = ${ss.orgId}`);
    expect(r).toEqual({ max_upload_bytes: String(100 * MB), max_payment_rows: 30_000, max_members: 8, limits_raised_by: operator.userId });
    const [a] = await rows(sql`select actor_user_id, summary, details from audit_events where org_id = ${ss.orgId} and action = 'self_serve_limits_changed'`);
    expect(a).toMatchObject({ actor_user_id: operator.userId, details: { maxMembers: 8, previous: { maxMembers: 5 } } });
    expect(String(a.summary)).toMatch(/\(platform console\)$/);
    expect((await selfServeWorkspace(ss.admin))!.limits).toEqual({ uploadBytes: 100 * MB, paymentRows: 30_000, members: 8 });
  });

  it("the console route: same origin, a platform operator; anyone else gets not-found", async () => {
    const outsiderCookie = await signInWithMfa("outsider@platform-ssb.example");
    const operatorCookie = await signInWithMfa("operator@platform-ssb.example");
    const call = (action: string, cookie: string, body: unknown, origin = ORIGIN) => selfServePOST(new Request(`${ORIGIN}/api/control/platform/self-serve/${action}`, {
      method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) });
    const body = { orgId: other.orgId, uploadMb: 60, paymentRows: 25_000, members: 6 };
    expect((await call("limits", outsiderCookie, body)).status).toBe(404);
    expect((await call("limits", operatorCookie, body, "https://elsewhere.example")).status).toBe(403);
    expect((await call("nothing", operatorCookie, body)).status).toBe(404);
    const ok = await call("limits", operatorCookie, body);
    expect(ok.status).toBe(200);
    expect(await num(sql`select count(*) as n from audit_events where org_id = ${other.orgId} and action = 'self_serve_limits_changed'`)).toBe(1);
  });

  it("a suspended organisation: members sign in and read; every write is refused with the plain message; unsuspending restarts the clock", async () => {
    await refused(setSelfServeSuspended(outsider, { orgId: ss.orgId, suspended: "true" }), /not found/);
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '20 days' where org_id = ${ss.orgId}`);
    await setSelfServeSuspended(operator, { orgId: ss.orgId, suspended: "true" });
    expect(await auditCount(ss.orgId, "self_serve_suspended")).toBe(1);
    // reads
    const ctx = ss.fin;
    expect((await listUploads(ctx)).uploads.length).toBeGreaterThan(0);
    expect((await selfServeWorkspace(ctx))!.suspendedAt).not.toBeNull();
    // writes: the service refuses first; the database refuses any write in the organisation
    const up = await refused(createUpload(ctx, { entityId: sc.SG.entityId, fileType: "orders_invoices", fileName: "more.csv", bytes: sc.sgOrdersCsv(["SG-7777,1.00,SGD,2026-11-01T00:00:00Z"]) }, key()), /WORKSPACE_SUSPENDED/);
    expect((up as RequestRefused).status).toBe(403);
    expect((up as Error).message).toMatch(/^This workspace is suspended, so nothing can be changed\. You can still sign in and read your data\./);
    const db = await refused(setRetentionDays(ss.admin, 30, key()), /workspace suspended|WORKSPACE_SUSPENDED/);
    expect(errorResponse(db).status).toBe(403);
    await refused(inviteMemberByLink(ss.admin, { email: "late@ss-alpha.example", role: "viewer" }), /WORKSPACE_SUSPENDED/);
    await refused(invitePerson(operator, { email: "late@ss-alpha.example", organisations: [{ orgId: ss.orgId, role: "viewer" }] }), /WORKSPACE_SUSPENDED/);
    await refused(withTenant({ userId: ss.ownerId, orgId: ss.orgId }, (tx) => tx.execute(sql`update merchant_policy set approver_roles = approver_roles where org_id = ${ss.orgId}`)), /workspace suspended/);
    // the scheduler skips it (the jobs login reads one boolean)
    expect((await jobsDb().execute(sql`select self_serve_org_paused(${ss.orgId}::uuid) as p`)).rows[0].p).toBe(true);
    expect((await jobsDb().execute(sql`select self_serve_org_paused(${s.orgs.a}::uuid) as p`)).rows[0].p).toBe(false);
    // the clean-up leaves a suspended organisation alone, however long nobody signs in
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '200 days', inactivity_warned_at = null where org_id = ${ss.orgId}`);
    const r = await runSelfServeCleanup(ownerDb(), { now: new Date(), dryRun: true, sender: null });
    expect(r.suspendedSkipped).toBe(1);
    expect(r.actions.length).toBe(0);
    await setSelfServeSuspended(operator, { orgId: ss.orgId, suspended: "false" });
    expect(await auditCount(ss.orgId, "self_serve_unsuspended")).toBe(1);
    const [after] = await rows(sql`select suspended_at, last_active_at > now() - interval '1 minute' as fresh from self_serve_orgs where org_id = ${ss.orgId}`);
    expect(after).toEqual({ suspended_at: null, fresh: true });
    await setRetentionDays(ss.admin, 90, key());
  });

  it("deleting needs the exact name; the organisation is unusable at once and erased by the clean-up, its audit record kept", async () => {
    const doomed = await makeSelfServe("doomed");
    await rawInvoices(doomed.orgId, ["D-1", "D-2"]);
    await refused(deleteSelfServeOrg(outsider, { orgId: doomed.orgId, confirmName: doomed.name }), /not found/);
    await refused(deleteSelfServeOrg(operator, { orgId: doomed.orgId, confirmName: "Self-serve doomed" }), /type the organisation's name exactly/);
    await refused(deleteSelfServeOrg(operator, { orgId: s.orgs.a, confirmName: "Merchant A (fictional)" }), /not found/);
    await deleteSelfServeOrg(operator, { orgId: doomed.orgId, confirmName: ` ${doomed.name} ` });
    const [d] = await rows(sql`select deleted_reason, deleted_by from self_serve_orgs where org_id = ${doomed.orgId}`);
    expect(d).toEqual({ deleted_reason: "operator", deleted_by: operator.userId });
    await refused(resolveTenant({ userId: doomed.ownerId, name: "Owner", email: doomed.ownerEmail }, doomed.slug), /not found|not a member|access/);
    await refused(grantMembership(ownerDb(), { orgSlug: doomed.slug, email: doomed.ownerEmail, role: "admin" }), /workspace deleted/);
    await refused(setSelfServeLimits(operator, { orgId: doomed.orgId, uploadMb: 60, paymentRows: 20_000, members: 5 }), /was deleted/);
    expect((await selfServeOrgs(operator)).find((o) => o.orgId === doomed.orgId)).toMatchObject({ status: "deleted", deletedReason: "operator", erasedAt: null, ownerEmail: doomed.ownerEmail });

    const dry = await runSelfServeCleanup(ownerDb(), { now: new Date(), dryRun: true, sender: null });
    expect(dry).toMatchObject({ dryRun: true, erased: 1, warned: 0, markedDeleted: 0 });
    expect(await num(sql`select count(*) as n from invoices where org_id = ${doomed.orgId}`)).toBe(2);

    const r = await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null });
    expect(r).toMatchObject({ erased: 1, warned: 0, markedDeleted: 0, residue: {} });
    const fp = await footprint(doomed.orgId);
    for (const [tb, c] of Object.entries(fp)) if (!["organizations", "users", "memberships", "audit_events", "self_serve_orgs", "self_serve_erasures"].includes(tb)) expect(c, tb).toBe("0");
    expect(fp.self_serve_orgs).toBe("1");
    expect(fp.self_serve_erasures).toBe("1");
    expect(JSON.parse(fp.organizations)).toMatchObject({ name: "Deleted workspace" });
    expect(JSON.parse(fp.organizations).slug).toMatch(/^deleted-[0-9a-f]{16}$/);
    const [owner] = await rows(sql`select email, name, image from users where id = ${doomed.ownerId}`);
    expect(owner.email).toMatch(/^deleted-[0-9a-f]{24}@deleted\.invalid$/);
    expect(owner.name).toBe("Deleted user");
    // who, what, when, why: the deletion and erasure events survive in the organisation's log, the receipt in merchant_deletions
    const [er] = await rows(sql`select deletion_id from self_serve_erasures where org_id = ${doomed.orgId}`);
    expect(await num(sql`select count(*) as n from merchant_deletions where id = ${er.deletion_id}`)).toBe(1);
    const kept = await rows(sql`select record->>'action' as action, record->>'actorRef' is not null as actor from retained_records
      where deletion_id = ${er.deletion_id} and kind = 'audit_event' and record->>'action' like 'self_serve_%'`);
    expect(kept).toEqual([{ action: "self_serve_deleted", actor: true }]);
    const [last] = await rows(sql`select action, actor_user_id, details from audit_events where org_id = ${doomed.orgId}`);
    expect(last).toMatchObject({ action: "self_serve_erased", actor_user_id: null, details: { reason: "operator", deletedBy: operator.userId, deletionId: er.deletion_id } });
    expect((await selfServeOrgs(operator)).find((o) => o.orgId === doomed.orgId)).toMatchObject({ status: "deleted", ownerEmail: null, name: "Deleted workspace" });
    // idempotent
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null })).toMatchObject({ erased: 0, warned: 0, markedDeleted: 0, actions: [] });
  });
});

describe("inactivity: warned at 30 days, deleted at 45, never another kind of organisation", () => {
  let idle: SelfServe;
  beforeAll(async () => {
    idle = await makeSelfServe("idle", { lastActiveDaysAgo: 31 });
  });

  it("warns once (an audit event; an email to each Admin when email is configured); a dry run changes nothing", async () => {
    const now = new Date();
    const dry = await runSelfServeCleanup(ownerDb(), { now, dryRun: true, sender: null });
    expect(dry).toMatchObject({ warned: 1, markedDeleted: 0, erased: 0 });
    expect((await rows(sql`select inactivity_warned_at from self_serve_orgs where org_id = ${idle.orgId}`))[0].inactivity_warned_at).toBeNull();
    const mail = new CapturingSender();
    const r = await runSelfServeCleanup(ownerDb(), { now, sender: mail, origin: "https://control.example" });
    expect(r).toMatchObject({ warned: 1, emailed: 1, markedDeleted: 0, erased: 0 });
    const due = deletionDue(new Date(String((await rows(sql`select last_active_at from self_serve_orgs where org_id = ${idle.orgId}`))[0].last_active_at)), now);
    expect(mail.sent).toEqual([expect.objectContaining({ to: idle.ownerEmail, kind: "self_serve_inactivity", text: expect.stringContaining(warningText(due)) })]);
    expect(await auditCount(idle.orgId, "self_serve_inactivity_warned")).toBe(1);
    // again the same day, and the next: nothing more
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(now.getTime() + DAY), sender: mail })).toMatchObject({ warned: 0, markedDeleted: 0, erased: 0 });
    expect(mail.sent.length).toBe(1);
    expect(r.emailsSkipped).toBe(0);
  });

  it("the banner shows the warning; a member's visit clears it (audited) and says so on that visit", async () => {
    const fin = idle.fin;
    expect((await selfServeWorkspace(fin))!.inactivityWarnedAt).not.toBeNull();
    resetActivityThrottleForTests();
    await noteActivity(fin);
    expect(activityNote(fin)?.clearedWarning?.due).toBeInstanceOf(Date);
    const [r] = await rows(sql`select inactivity_warned_at, last_active_at > now() - interval '1 minute' as fresh from self_serve_orgs where org_id = ${idle.orgId}`);
    expect(r).toEqual({ inactivity_warned_at: null, fresh: true });
    expect(await auditCount(idle.orgId, "self_serve_inactivity_cleared")).toBe(1);
    expect(await num(sql`select count(*) as n from self_serve_activity_days where org_id = ${idle.orgId} and day = (now() at time zone 'UTC')::date`)).toBe(1);
    // throttled: a second visit within the hour does not write
    // B338: 10 minutes back, but never before today's UTC midnight: between 00:00 and 00:10 UTC the old shift moved the visit to
    // yesterday, so the database (rightly) counted the next touch as a new day and this assertion failed (CI run 31 Dec 00:02 UTC)
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = greatest(last_active_at - interval '10 minutes', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') where org_id = ${idle.orgId}`);
    const before = (await rows(sql`select last_active_at from self_serve_orgs where org_id = ${idle.orgId}`))[0].last_active_at;
    await noteActivity(fin);
    expect((await rows(sql`select last_active_at from self_serve_orgs where org_id = ${idle.orgId}`))[0].last_active_at).toEqual(before);
    // in the database too (another process): within the hour on the same day, nothing is written
    resetActivityThrottleForTests();
    const again = await withTenant({ userId: fin.userId, orgId: fin.orgId }, (tx) => tx.execute(sql`select touched from self_serve_touch()`));
    expect(again.rows[0].touched).toBe(false);
    // a non-member's touch does nothing
    const stranger = await withTenant({ userId: ss.ownerId, orgId: idle.orgId }, (tx) => tx.execute(sql`select touched from self_serve_touch()`));
    expect(stranger.rows[0].touched).toBe(false);
  });

  it("deletes at 45 days (never sooner than 15 days after the warning), keeps the audit record, and is idempotent", async () => {
    // warned 5 days ago, last seen 50 days ago: the 15 days' notice is not over
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '50 days', inactivity_warned_at = now() - interval '5 days' where org_id = ${idle.orgId}`);
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null })).toMatchObject({ warned: 0, markedDeleted: 0, erased: 0 });
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(Date.now() + 9 * DAY), sender: null })).toMatchObject({ markedDeleted: 0 });
    // 46 days, warned 16 days ago
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '46 days', inactivity_warned_at = now() - interval '16 days' where org_id = ${idle.orgId}`);
    const dry = await runSelfServeCleanup(ownerDb(), { now: new Date(), dryRun: true, sender: null });
    expect(dry).toMatchObject({ markedDeleted: 1, erased: 1 });
    expect((await rows(sql`select deleted_at from self_serve_orgs where org_id = ${idle.orgId}`))[0].deleted_at).toBeNull();
    const r = await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null });
    expect(r).toMatchObject({ markedDeleted: 1, erased: 1, warned: 0, residue: {} });
    const [d] = await rows(sql`select deleted_reason, deleted_by, deleted_at is not null as deleted from self_serve_orgs where org_id = ${idle.orgId}`);
    expect(d).toEqual({ deleted_reason: "inactive", deleted_by: null, deleted: true });
    const [er] = await rows(sql`select deletion_id from self_serve_erasures where org_id = ${idle.orgId}`);
    expect((await rows(sql`select record->>'action' as action from retained_records
      where deletion_id = ${er.deletion_id} and kind = 'audit_event' and record->>'action' like 'self_serve_%' order by occurred_at, position`)))
      .toEqual([{ action: "self_serve_inactivity_warned" }, { action: "self_serve_inactivity_cleared" }, { action: "self_serve_deleted" }]);
    expect(await rows(sql`select action, details->>'reason' as reason from audit_events where org_id = ${idle.orgId}`)).toEqual([{ action: "self_serve_erased", reason: "inactive" }]);
    expect(await num(sql`select count(*) as n from organization_memberships where org_id = ${idle.orgId} and revoked_at is null`)).toBe(0);
    expect(await num(sql`select count(*) as n from users where email = 'finance@ss-idle.example'`)).toBe(0); // belonged only here
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null })).toMatchObject({ warned: 0, markedDeleted: 0, erased: 0, actions: [] });
  });

  it("NEVER touches an invited, a console-created or a sample organisation, even with years-old activity", async () => {
    const kinds = { invited: s.orgs.a, console: consoleOrg, sample: sampleOrg };
    for (const id of Object.values(kinds)) {
      await ownerDb().execute(sql`update organizations set created_at = now() - interval '900 days' where id = ${id}`);
      await ownerDb().execute(sql`update users set last_sign_in_at = now() - interval '800 days' where id in (select user_id from organization_memberships where org_id = ${id})`);
    }
    const before = Object.fromEntries(await Promise.all(Object.entries(kinds).map(async ([k, id]) => [k, await footprint(id)] as const)));
    // a clock years ahead: every self-serve organisation is due; nothing else may move
    const mail = new CapturingSender();
    for (const at of [new Date(Date.now() + 400 * DAY), new Date(Date.now() + 800 * DAY), new Date(Date.now() + 1200 * DAY)]) {
      await runSelfServeCleanup(ownerDb(), { now: at, sender: mail });
    }
    for (const [k, id] of Object.entries(kinds)) expect(await footprint(id), k).toEqual(before[k]);
    for (const id of Object.values(kinds)) expect(await num(sql`select count(*) as n from audit_events where org_id = ${id} and action like 'self_serve_%'`)).toBe(0);
    const recipients = new Set(mail.sent.map((m) => m.to));
    for (const e of ["finance@live-a-ssb.example", "admin@live-a-ssb.example", "first@console-ssb.example"]) expect(recipients.has(e)).toBe(false);
    // ...and the self-serve ones were processed (proving the clock reached them)
    expect(await num(sql`select count(*) as n from self_serve_orgs where deleted_at is null and suspended_at is null`)).toBe(0);
  });
});

describe("the operator's Sign-ups section", () => {
  it("is shown with self sign-up on or any self-serve organisation; counts sign-ups and active workspaces per UTC day", async () => {
    await refused(selfServeDaily(outsider), /not found/);
    expect((await signupsSectionShown(operator)).shown).toBe(true);
    const today = new Date().toISOString().slice(0, 10), yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    await ownerDb().execute(sql`insert into self_serve_activity_days (org_id, day) values (${ss.orgId}, ${yesterday}::date), (${other.orgId}, ${yesterday}::date) on conflict do nothing`);
    await ownerDb().execute(sql`update self_serve_orgs set created_at = now() - interval '1 day' where org_id = ${other.orgId}`);
    const daily = await selfServeDaily(operator, 30);
    expect(daily.length).toBe(30);
    expect(daily[0].day).toBe(today);
    const expectSignups = await num(sql`select count(*) as n from self_serve_orgs where (created_at at time zone 'UTC')::date = (now() at time zone 'UTC')::date`);
    expect(daily[0].signups).toBe(expectSignups);
    expect(daily[1]).toEqual({ day: yesterday, signups: 1, active: 2 });
    expect(daily.slice(2).every((d) => d.signups === 0 && d.active === 0)).toBe(true);
    await refused(withProvisioning({ userId: operator.userId }, (tx) => tx.call("prov_selfserve_daily", [0])), /1–366 days/);
  });

  it("exports the Last 30 days table as CSV for the operator only: the screen's rows in its order, counts only (B169)", async () => {
    await refused(signupsDailyCsv(outsider), /not found/);
    const daily = await selfServeDaily(operator, 30);
    const r = await signupsDailyCsv(operator, new Date("2026-12-24T12:00:00Z"));
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("day_utc,signups,active_workspaces");
    expect(lines.slice(1)).toEqual(daily.map((d) => `${d.day},${d.signups},${d.active}`));
    expect(r.rows).toBe(30);
    expect(r.fileName).toBe("clearline-signups-daily-2026-12-24.csv");
    expect(r.body).not.toMatch(/@|ssb/);
  });

  it("is hidden with the flag unset and no self-serve organisation, shown with the flag", () => {
    expect(shownAtStart).toEqual({ unset: false, flag: true });
  });
});
