/**
 * v1 phase 1.1 onboarding against PostgreSQL 16: the narrow `clearline_provisioning` role (drizzle/0049), the
 * platform console, invitations, the merchant's setup wizard, and invite-only sign-up. The runtime role's grants are
 * compared with a snapshot captured before the provisioning role existed. Fictional organisations and people only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { runtimeGrantSnapshot } from "./runtime-grants";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase, withProvisioning } from "../../src/server/db/provisioning";
import { setEmailSenderForTests } from "../../src/server/email";
import { lastInvitation, readOutbox } from "../support/email-outbox";
import { createUser, grantMembership } from "../../src/server/admin";
import { createMerchant, createProvider } from "../../src/server/merchant-setup";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { defaultPolicyFor } from "../../src/lib/clearline/merchant/config";
import { acceptInvitation, tokenSha256 } from "../../src/server/onboarding/invitations";
import { createOrganizationAndInvite, platformOrgs, reinviteFirstAdmin, requirePlatformOperator } from "../../src/server/onboarding/platform";
import { grantPlatformOperator, inviteFirstAdmin, revokePlatformOperator } from "../../src/server/onboarding/operator";
import * as wizard from "../../src/server/onboarding/wizard";
import { GET as authGET, POST as authPOST } from "../../src/app/api/auth/[...all]/route";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning; scripts/db/setup-local.sh with a 5th password)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;

const ORIGIN = process.env.CLEARLINE_ORIGIN!;
// wave 1: the one EmailSender, the local outbox table (read here as the owner; the web app can only insert)
process.env.CLEARLINE_EMAIL_SENDER = "outbox";
const OWNER_URL = process.env.CLEARLINE_TEST_OWNER_URL!;
const provPool = new Pool({ connectionString: process.env.CLEARLINE_TEST_PROVISIONING_URL, max: 2 });
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, re: RegExp, what?: string) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`, what).toMatch(new RegExp(re.source, "i")); return e; }
  throw new Error(`expected a refusal ${re}${what ? ` (${what})` : ""}`);
}
/** One statement on the provisioning LOGIN itself, as an attacker holding its password would run it. */
async function asProvisioningLogin(text: string, ctx: { userId?: string; orgId?: string } = {}) {
  const c = await provPool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)", [ctx.userId ?? "", ctx.orgId ?? ""]);
    return (await c.query(text)).rows;
  } finally { await c.query("rollback").catch(() => undefined); c.release(); }
}
/** The newest invitation email to `to`, and its token. */
const lastInvite = (to: string) => lastInvitation(OWNER_URL, to);

const ids: Record<string, string> = {};
const orgs: Record<string, string> = {};
let admin: TenantContext, finance: TenantContext, otherAdmin: TenantContext;

beforeAll(async () => {
  await resetBlank();
  const db = ownerDb();
  orgs.prov = (await createProvider(db, { slug: "xb1-provider", name: "Fictional Provider (xb1)", timezone: "Asia/Singapore" })).orgId;
  orgs.a = (await createMerchant(db, { slug: "xb1-merchant-a", name: "Fictional Merchant A", timezone: "Asia/Singapore" })).orgId;
  orgs.b = (await createMerchant(db, { slug: "xb1-merchant-b", name: "Fictional Merchant B", timezone: "Asia/Dubai" })).orgId;
  for (const [email, slug, role] of [["admin@xb1-a.example", "xb1-merchant-a", "admin"], ["finance@xb1-a.example", "xb1-merchant-a", "finance"], ["admin@xb1-b.example", "xb1-merchant-b", "admin"]] as const) {
    ids[email] = await createUser(db, { email, name: `${email.split("@")[0]} (fictional)`, password: PASSWORD });
    await grantMembership(db, { orgSlug: slug, email, role });
  }
  ids.operator = await createUser(db, { email: "operator@platform.example", name: "Operator (fictional)", password: PASSWORD });
  const p = (email: string) => ({ userId: ids[email], name: email, email });
  admin = await resolveTenant(p("admin@xb1-a.example"), "xb1-merchant-a");
  finance = await resolveTenant(p("finance@xb1-a.example"), "xb1-merchant-a");
  otherAdmin = await resolveTenant(p("admin@xb1-b.example"), "xb1-merchant-b");
}, 120_000);
afterEach(() => { setEmailSenderForTests(undefined); delete process.env.CLEARLINE_PLATFORM_CONSOLE; });
afterAll(async () => { await provPool.end(); await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("the runtime role is exactly unchanged", () => {
  it("its grants, memberships, attributes and policies equal the reviewed snapshot (wave 1 stack; B1 itself changed nothing)", async () => {
    const before = JSON.parse(readFileSync(path.join(__dirname, "fixtures/runtime-grants.json"), "utf8")) as string[];
    const after = await runtimeGrantSnapshot((t) => ownerDb().execute(sql.raw(t)) as never);
    expect(after).toEqual(before);
    // and it reaches none of the new tables or functions
    for (const tb of ["platform_operators", "org_invitations", "org_setup_steps"]) {
      expect((await rows(sql`select has_table_privilege('clearline_runtime', ${tb}, 'SELECT') as s, has_table_privilege('clearline_runtime', ${tb}, 'INSERT') as i`))[0]).toEqual({ s: false, i: false });
    }
    expect((await rows(sql`select count(*)::int as n from pg_proc where proname like 'prov\\_%' and has_function_privilege('clearline_runtime', oid, 'EXECUTE')`))[0].n).toBe(0);
  });

  it("the runtime login cannot call a provisioning function or read the onboarding tables", async () => {
    const runtime = new Pool({ connectionString: process.env.CLEARLINE_TEST_RUNTIME_URL, max: 1 });
    try {
      await refused(runtime.query("select prov_setup_state()"), /permission denied/);
      await refused(runtime.query("select * from org_invitations"), /permission denied/);
      await refused(runtime.query("select * from platform_operators"), /permission denied/);
    } finally { await runtime.end(); }
  });
});

describe("the provisioning role holds only its function grants", () => {
  it("is NOBYPASSRLS, not a superuser, owns nothing, is not the runtime role, and has no privilege on any table or sequence", async () => {
    expect(await rows(sql`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, pg_has_role('clearline_provisioning', 'clearline_app', 'MEMBER') as app from pg_roles where rolname = 'clearline_provisioning'`))
      .toEqual([{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, app: false }]);
    expect((await rows(sql`select count(*)::int as n from pg_class c join pg_roles r on r.oid = c.relowner where r.rolname = 'clearline_provisioning'`))[0].n).toBe(0);
    const tablePrivs = await rows(sql`select c.relname, p from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
      where n.nspname = 'public' and c.relkind in ('r','p','v','m','f','S') and has_table_privilege('clearline_provisioning', c.oid, p)`);
    expect(tablePrivs).toEqual([]);
    expect((await rows(sql`select has_schema_privilege('clearline_provisioning', 'public', 'CREATE') as c`))[0].c).toBe(false);
  });

  it("may execute exactly the 40 prov_* entry points (the internal helpers are not executable), besides what PUBLIC may execute", async () => {
    const fns = (await rows(sql`select p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'prov\\_%' and has_function_privilege('clearline_provisioning', p.oid, 'EXECUTE') order by 1`)).map((r) => r.f);
    // v1/email-access: 0096 (prov_accept_pending_invitations, prov_signin_eligible) and 0097 (batch invitations) and 0098 (the sample company)
    // v1/self-serve: 0101 (prov_selfserve_signup, self sign-up)
    // v1/self-serve part B: 0102 (the platform console's Sign-ups section: prov_selfserve_*; prov_selfserve_audit is internal)
    // fix/sample-company-server-build: 0108 (prov_sample_due, prov_sample_failed, prov_sample_failures)
    // v3 Step 10: 0114 (prov_add_entity_wallet, prov_remove_entity_wallet: the wallet list per entity)
    // v4 P1: 0122 (prov_public_demo_open, the public demo's read-only visitor; it takes no argument)
    // v4 P0: 0129 (prov_sample_repair, prov_sample_retire: recovering a stuck sample company)
    expect(fns).toEqual(["prov_accept_invitation", "prov_accept_invitation_batch", "prov_accept_pending_invitations", "prov_add_bank_account", "prov_add_entity", "prov_add_entity_wallet", "prov_add_mapping_template", "prov_invite_member", "prov_is_platform_operator", "prov_link_provider", "prov_mark_step", "prov_member_deactivate", "prov_member_invite", "prov_member_revoke_invitation", "prov_platform_create_org", "prov_platform_invite_admin", "prov_platform_invite_person", "prov_platform_invite_targets", "prov_platform_orgs", "prov_public_demo_open", "prov_queue_invitation_email", "prov_remove_entity_wallet", "prov_revoke_invitation", "prov_sample_companies", "prov_sample_create", "prov_sample_due", "prov_sample_failed", "prov_sample_failures", "prov_sample_lease", "prov_sample_people", "prov_sample_progress", "prov_sample_repair", "prov_sample_retire", "prov_selfserve_daily", "prov_selfserve_delete", "prov_selfserve_orgs", "prov_selfserve_set_limits", "prov_selfserve_set_suspended", "prov_selfserve_signup", "prov_set_entity_ledger", "prov_setup_state", "prov_signin_eligible"]);
    // everything else it may execute, PUBLIC (hence the runtime role) may execute too: nothing extra was granted
    expect(await rows(sql`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname not like 'prov\\_%'
      and has_function_privilege('clearline_provisioning', p.oid, 'EXECUTE') and not has_function_privilege('clearline_runtime', p.oid, 'EXECUTE')`)).toEqual([]);
  });

  it("cannot read any organisation's rows, write a table, create an object or call an internal helper", async () => {
    const as = { userId: ids["admin@xb1-a.example"], orgId: orgs.a };
    for (const q of ["select * from organizations", "select * from users", "select * from accounts", "select * from merchant_entities", "select * from bank_accounts",
      "select * from org_invitations", "select * from audit_events", "select * from organization_memberships"]) {
      await refused(asProvisioningLogin(q, as), /permission denied/, q);
    }
    await refused(asProvisioningLogin(`insert into merchant_entities (org_id, id, name, functional_currency, ledger, timezone) values ('${orgs.a}', 'X', 'X', 'SGD', 'none', 'UTC')`, as), /permission denied/);
    await refused(asProvisioningLogin(`update organizations set provider_org_id = null`, as), /permission denied/);
    await refused(asProvisioningLogin(`insert into platform_operators (user_id) values ('${ids["admin@xb1-a.example"]}')`, as), /permission denied/);
    await refused(asProvisioningLogin("create table prov_owned (x int)", as), /permission denied/);
    await refused(asProvisioningLogin(`select prov_audit('${orgs.a}', 'x', 'x', 'x', 'x', '{}')`, as), /permission denied/);
    await refused(asProvisioningLogin("select prov_admin_org()", as), /permission denied/);
    await refused(asProvisioningLogin("select prov_insert_invitation(null, 'a@b.example', 'admin', repeat('a', 64), now() + interval '1 day', 'cli')", as), /permission denied/);
  });

  it("an Admin's context reaches only its own organisation: another organisation is refused, and so is a context with no user", async () => {
    // admin of A pointing app.org_id at B (where they are no member)
    await refused(asProvisioningLogin("select prov_setup_state()", { userId: ids["admin@xb1-a.example"], orgId: orgs.b }), /only an Admin of this organisation/);
    await refused(asProvisioningLogin("select prov_add_entity('ENT-X', 'X', 'SGD', 'UTC', 0, 'none')", { userId: ids["admin@xb1-a.example"], orgId: orgs.b }), /only an Admin/);
    await refused(asProvisioningLogin("select prov_invite_member('x@xb1-b.example', 'admin', repeat('b', 64), now() + interval '1 day')", { userId: ids["admin@xb1-a.example"], orgId: orgs.b }), /only an Admin/);
    await refused(asProvisioningLogin("select prov_setup_state()", {}), /no signed-in user/);
    // a provider organisation has no setup wizard
    await refused(asProvisioningLogin("select prov_setup_state()", { userId: ids["admin@xb1-a.example"], orgId: orgs.prov }), /only an Admin/);
    // the platform functions need a platform operator
    await refused(asProvisioningLogin("select * from prov_platform_orgs()", { userId: ids["admin@xb1-a.example"] }), /only a platform operator/);
    // v1/self-serve part B: the Sign-ups functions check the operator too; the audit helper is not executable
    for (const q of ["select * from prov_selfserve_orgs()", "select * from prov_selfserve_daily(30)", `select prov_selfserve_set_limits('${orgs.b}', 104857600, 30000, 8)`,
      `select prov_selfserve_set_suspended('${orgs.b}', true)`, `select prov_selfserve_delete('${orgs.b}', 'x')`]) await refused(asProvisioningLogin(q, { userId: ids["admin@xb1-a.example"] }), /only a platform operator/);
    await refused(asProvisioningLogin(`select prov_selfserve_audit('${orgs.b}', 'x', 'x', '{}')`, { userId: ids["admin@xb1-a.example"] }), /permission denied/);
    await refused(asProvisioningLogin(`select prov_platform_invite_admin('${orgs.b}', 'x@xb1-b.example', repeat('c', 64), now() + interval '1 day')`, { userId: ids["admin@xb1-a.example"] }), /only a platform operator/);
    expect((await rows(sql`select count(*)::int as n from org_invitations`))[0].n).toBe(0);
  });
});

describe("the setup wizard (merchant Admin, provisioning role)", () => {
  it("a non-Admin is refused in the server and again in the database", async () => {
    await refused(wizard.addEntity(finance, { entityId: "ENT-F", name: "No (fictional)", currency: "SGD", timezone: "Asia/Singapore" }), /Only an Admin/);
    await refused(wizard.setupView(finance), /Only an Admin/);
    // a Finance member's context straight into the database function: refused there too
    await refused(withProvisioning({ userId: finance.userId, orgId: finance.orgId }, (tx) => tx.call("prov_add_entity", ["ENT-F", "No", "SGD", "UTC", 0, "none"])), /only an Admin/);
    await refused(withProvisioning({ userId: finance.userId, orgId: finance.orgId }, (tx) => tx.call("prov_mark_step", ["entities"])), /only an Admin/);
    expect((await rows(sql`select count(*)::int as n from merchant_entities where id = 'ENT-F'`))[0].n).toBe(0);
  });

  it("happy path: entities with the approved default policy, ledger, bank account, provider, mapping template, an invitation accepted, then finish", async () => {
    const view0 = await wizard.setupView(admin);
    expect(view0).toMatchObject({ orgName: "Fictional Merchant A", kind: "merchant", finished: false, entities: [], invitations: [], providerName: null });

    expect(await wizard.addEntity(admin, { entityId: "ENT-SG", name: "Fictional Merchant A Pte (fictional)", currency: "SGD", timezone: "Asia/Singapore" }))
      .toMatchObject({ status: "created", utcOffsetMinutes: 480 });
    expect(await wizard.addEntity(admin, { entityId: "ENT-SG", name: "Fictional Merchant A Pte (fictional)", currency: "SGD", timezone: "Asia/Singapore" })).toMatchObject({ status: "exists" });
    await refused(wizard.addEntity(admin, { entityId: "ENT-SG", name: "Changed", currency: "USD", timezone: "Asia/Singapore" }), /already exists with different values/);
    await wizard.addEntity(admin, { entityId: "ENT-US", name: "Fictional Merchant A Inc (fictional)", currency: "USD", timezone: "UTC", utcOffset: "UTC" });
    await wizard.addEntity(admin, { entityId: "ENT-AE", name: "Fictional Merchant A FZ (fictional)", currency: "AED", timezone: "Asia/Dubai", ledger: "xero" });
    // the default policy written by the database equals the approved per-currency default, imported bank lines never verify
    for (const [ent, cur] of [["ENT-SG", "SGD"], ["ENT-US", "USD"], ["ENT-AE", "AED"]] as const) {
      const d = defaultPolicyFor(cur);
      expect((await rows(sql`select tolerance_bps, tolerance_abs_minor::text as abs, tolerance_combine, writeoff_threshold_minor::text as w, approver_roles,
        allow_imported_bank_lines_as_verified as imported, sender_fee_bound_base_units::text as fee, revision from merchant_policy where org_id = ${orgs.a} and entity_id = ${ent}`))[0])
        .toEqual({ tolerance_bps: d.tolerancePct, abs: d.toleranceAbsMinor.toString(), tolerance_combine: "larger", w: d.writeoffThresholdMinor.toString(), approver_roles: ["approver"],
          imported: false, fee: d.senderFeeBoundBaseUnits.toString(), revision: 1 });
    }
    expect(defaultPolicyFor("AED").toleranceAbsMinor).toBe(2000n);
    await wizard.markStep(admin, { step: "entities" });

    expect(await wizard.setLedger(admin, { entityId: "ENT-SG", ledger: "quickbooks" })).toMatchObject({ status: "changed" });
    expect(await wizard.setLedger(admin, { entityId: "ENT-SG", ledger: "quickbooks" })).toMatchObject({ status: "unchanged" });
    await refused(wizard.setLedger(admin, { entityId: "ENT-NOPE", ledger: "xero" }), /no such entity/);
    await wizard.markStep(admin, { step: "ledger" });

    await refused(wizard.addBankAccount(admin, { entityId: "ENT-SG", name: "Operating", currency: "SGD", last4: "123456789", bankName: "Fictional Bank" }), /LAST FOUR/);
    const acct = await wizard.addBankAccount(admin, { entityId: "ENT-SG", name: "Operating", currency: "SGD", last4: "4321", bankName: "Fictional Bank", bic: "FICTSGSGXXX" });
    await wizard.addBankAccount(admin, { entityId: "ENT-SG", name: "USD collections", currency: "USD", last4: "ab12", bankName: "Fictional Bank" });
    expect((await rows(sql`select account_last4, created_by from bank_accounts where id = ${acct.bankAccountId}`))[0]).toEqual({ account_last4: "4321", created_by: admin.userId });
    await wizard.markStep(admin, { step: "bank_accounts" });
    await wizard.markStep(admin, { step: "tolerance" });

    await refused(wizard.linkProvider(admin, { providerSlug: "xb1-merchant-b" }), /no provider has that code/);
    expect(await wizard.linkProvider(admin, { providerSlug: "xb1-provider" })).toEqual({ status: "linked" });
    expect((await rows(sql`select provider_org_id from organizations where id = ${orgs.a}`))[0].provider_org_id).toBe(orgs.prov);
    expect((await rows(sql`select count(*)::int as n from provider_grants where merchant_org_id = ${orgs.a}`))[0].n).toBe(0);
    await wizard.markStep(admin, { step: "provider" });

    const tpl = await wizard.addMappingTemplate(admin, { fileType: "bank_statement", name: "Fictional Bank CSV", headerLine: "Value Date,Description,Amount,Currency,Bank Account,Reference" });
    expect(tpl).toMatchObject({ version: 1 });
    expect((await rows(sql`select created_by, provider_org_id from mapping_templates where id = ${tpl.templateId}`))[0]).toEqual({ created_by: admin.userId, provider_org_id: null });
    await refused(wizard.addMappingTemplate(admin, { fileType: "orders_invoices", name: "Too thin", headerLine: "Colour,Size" }), /not complete/);
    await wizard.markStep(admin, { step: "mapping_templates" });

    const inv = await wizard.inviteMember(admin, { email: "New.Finance@xb1-a.example", role: "finance" });
    const { message, token } = await lastInvite("new.finance@xb1-a.example");
    expect(message.subject).toBe("You are invited to Fictional Merchant A on Clearline");
    expect((await rows(sql`select token_sha256, status, invited_via, invited_by from org_invitations where id = ${inv.invitationId}`))[0])
      .toEqual({ token_sha256: tokenSha256(token), status: "pending", invited_via: "merchant_admin", invited_by: admin.userId });
    expect((await wizard.setupView(admin)).invitations).toMatchObject([{ id: inv.invitationId, email: "new.finance@xb1-a.example", role: "finance", expired: false }]);
    await refused(acceptInvitation({ token, name: "New Finance (fictional)" }), /needs a password/);
    expect(await acceptInvitation({ token, name: "New Finance (fictional)", password: "a-long-fictional-pass-01" })).toEqual({ orgSlug: "xb1-merchant-a", role: "finance", existingUser: false });
    await refused(acceptInvitation({ token, name: "Again", password: "a-long-fictional-pass-01" }), /not valid/);
    const res = await authPOST(new Request(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": "198.51.100.201" },
      body: JSON.stringify({ email: "new.finance@xb1-a.example", password: "a-long-fictional-pass-01" }) }));
    expect(res.status).toBe(200);
    expect((await rows(sql`select m.role from organization_memberships m join users u on u.id = m.user_id where u.email = 'new.finance@xb1-a.example' and m.org_id = ${orgs.a}`))).toEqual([{ role: "finance" }]);
    await wizard.markStep(admin, { step: "members" });

    const done = await wizard.setupView(admin);
    expect(Object.keys(done.steps).sort()).toEqual(["bank_accounts", "entities", "ledger", "mapping_templates", "members", "provider", "tolerance"]);
    expect(done.entities.map((e) => [e.id, e.ledger, e.policy?.isDefault])).toEqual([["ENT-AE", "xero", true], ["ENT-SG", "quickbooks", true], ["ENT-US", "none", true]]);
    expect(done.bankAccounts).toHaveLength(2);
    expect(done.providerName).toBe("Fictional Provider (xb1)");

    expect(await wizard.markStep(admin, { step: "finish" })).toMatchObject({ status: "done" });
    expect((await wizard.setupView(admin)).finished).toBe(true);
    // after Finish, every wizard write is refused
    await refused(wizard.addEntity(admin, { entityId: "ENT-LATE", name: "Late (fictional)", currency: "SGD", timezone: "Asia/Singapore" }), /setup is finished/);
    await refused(wizard.inviteMember(admin, { email: "late@xb1-a.example", role: "viewer" }), /setup is finished/);

    // every write is audited with the Admin as actor (the acceptance with the new member as actor)
    const audit = await rows(sql`select action, actor_user_id from audit_events where org_id = ${orgs.a} and summary like '%provisioning role%' order by seq`);
    const actions = audit.map((r) => r.action);
    for (const a of ["merchant_entity_created", "merchant_entity_ledger_set", "bank_account_created", "merchant_provider_linked", "mapping_template_saved", "invitation_created", "invitation_accepted", "setup_step_done", "setup_finished"]) {
      expect(actions, a).toContain(a);
    }
    expect(audit.filter((r) => r.action !== "invitation_accepted").every((r) => r.actor_user_id === admin.userId)).toBe(true);
    expect(audit.filter((r) => r.action === "merchant_entity_created")).toHaveLength(3);
  });

  it("finish needs the entities, ledger and tolerance steps; an Admin of another merchant still sees only its own setup", async () => {
    await refused(wizard.markStep(otherAdmin, { step: "finish" }), /at least one entity/);
    await wizard.addEntity(otherAdmin, { entityId: "ENT-B", name: "Fictional Merchant B FZ (fictional)", currency: "AED", timezone: "Asia/Dubai" });
    await refused(wizard.markStep(otherAdmin, { step: "finish" }), /confirm the entities, ledger and tolerance/);
    const v = await wizard.setupView(otherAdmin);
    expect(v.entities.map((e) => e.id)).toEqual(["ENT-B"]);
    expect(v.finished).toBe(false);
    expect(v.invitations).toEqual([]);
  });

  it("wave 1: an Admin limited to some entities cannot run setup, through the service or the provisioning login", async () => {
    // B3's entity scope meets B1's wizard: the prov_* functions are SECURITY DEFINER, so 0069 checks the scope inside
    const email = "scoped.admin@xb1-b.example";
    ids[email] = await createUser(ownerDb(), { email, name: "Scoped Admin B (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: "xb1-merchant-b", email, role: "admin", entities: ["ENT-B"] });
    const scoped = await resolveTenant({ userId: ids[email], name: "Scoped Admin B", email }, "xb1-merchant-b");
    expect(scoped.entityScope).toEqual(["ENT-B"]);
    await refused(wizard.addEntity(scoped, { entityId: "ENT-B2", name: "Another (fictional)", currency: "AED", timezone: "Asia/Dubai" }), /limited to some entities/);
    await refused(wizard.inviteMember(scoped, { email: "via-scoped@xb1-b.example", role: "admin" }), /limited to some entities/);
    const as = { userId: ids[email], orgId: orgs.b };
    await refused(asProvisioningLogin("select prov_add_entity('ENT-B3', 'X (fictional)', 'AED', 'Asia/Dubai', 240, 'none')", as), /limited to some entities/);
    await refused(asProvisioningLogin("select prov_add_bank_account('ENT-B', 'Other (fictional)', 'AED', '1234', 'Fictional Bank', null)", as), /limited to some entities/);
    await refused(asProvisioningLogin("select prov_invite_member('via-scoped@xb1-b.example', 'admin', repeat('e', 64), now() + interval '1 day')", as), /limited to some entities/);
    await refused(asProvisioningLogin("select prov_setup_state()", as), /limited to some entities/);
    expect((await rows(sql`select count(*)::int as n from merchant_entities where org_id = ${orgs.b} and id in ('ENT-B2', 'ENT-B3')`))[0].n).toBe(0);
    // the unscoped Admin of the same organisation still can
    expect((await wizard.setupView(otherAdmin)).entities.map((e) => e.id)).toEqual(["ENT-B"]);
    // v3 Step 10 (0114): the wallet list is setup too — a scoped Admin cannot add a wallet either
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'ethereum', '0x${"ab".repeat(20)}', 'Receipts (fictional)')`, as), /limited to some entities/);
  });

  it("v3 Step 10 (0114): an unscoped Admin adds and removes an entity's wallets; the app reads them and writes nothing", async () => {
    const as = { userId: otherAdmin.userId, orgId: orgs.b };
    const eth = `0x${"ab".repeat(20)}`, tron = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
    const c = await provPool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)", [as.userId, as.orgId]);
      const add = async (net: string, addr: string, label: string) => String((await c.query("select prov_add_entity_wallet('ENT-B', $1, $2, $3) as id", [net, addr, label])).rows[0].id);
      const a = await add("ethereum", eth, "Receipts (fictional)");
      expect(await add("ethereum", eth, "Another label")).toBe(a); // idempotent: the same active wallet keeps its id and label
      const t = await add("tron", tron, " Tron receipts (fictional) ");
      expect(t).not.toBe(a);
      expect((await c.query("select prov_remove_entity_wallet($1) as r", [t])).rows[0].r).toBe(true);
      expect((await c.query("select prov_remove_entity_wallet($1) as r", [t])).rows[0].r).toBe(false); // nothing active left to remove
      await c.query("commit");
    } finally { await c.query("rollback").catch(() => undefined); c.release(); }
    const saved = await rows(sql`select network, address, label, status, created_by, removed_at is not null as removed from entity_wallets where org_id = ${orgs.b} order by network`);
    expect(saved).toEqual([
      { network: "ethereum", address: eth, label: "Receipts (fictional)", status: "active", created_by: otherAdmin.userId, removed: false },
      { network: "tron", address: tron, label: "Tron receipts (fictional)", status: "removed", created_by: otherAdmin.userId, removed: true },
    ]);
    const audited = await rows(sql`select action from audit_events where org_id = ${orgs.b} and action like 'entity_wallet_%' order by at, action`);
    expect(audited.map((r) => r.action)).toEqual(["entity_wallet_added", "entity_wallet_added", "entity_wallet_removed"]);
    // refusals: bad address for the network, unknown entity, another entity already watching the wallet
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'ethereum', '${eth.toUpperCase().replace("0X", "0x")}', 'x')`, as), /not a wallet address/);
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'tron', '${eth}', 'x')`, as), /not a wallet address/);
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'base', '${eth}', 'x')`, as), /ethereum, tron or solana/);
    // B175 (0143): a Solana account (base58, case kept) is accepted by the function; the app offers it only behind both switches
    const sol = "4wBqpZM9xaSheZzJSMawUKKwhdpChKbZ5eu5ky4Vigw"; // fictional: base58 of the bytes 1..32
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'solana', '${eth}', 'x')`, as), /not a wallet address/);
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'solana', '0OIl${sol.slice(4)}', 'x')`, as), /not a wallet address/);
    expect(String((await asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'solana', '${sol}', 'Solana receipts (fictional)') as id`, as))[0].id)).toMatch(/^[0-9a-f-]{36}$/); // rolled back by the helper
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-NOPE', 'ethereum', '${eth}', 'x')`, as), /no such entity/);
    await refused(asProvisioningLogin(`select prov_add_entity_wallet('ENT-B', 'ethereum', '${eth}', '   ')`, as), /label/);
    // the table itself: never re-pointed, never deleted, a removed wallet is never restored (schema owner, triggers still fire)
    await refused(ownerDb().execute(sql`update entity_wallets set address = ${`0x${"cd".repeat(20)}`} where org_id = ${orgs.b} and network = 'ethereum'`), /never change/);
    await refused(ownerDb().execute(sql`update entity_wallets set status = 'active', removed_at = null where org_id = ${orgs.b} and network = 'tron'`), /never restored/);
    await refused(ownerDb().execute(sql`delete from entity_wallets where org_id = ${orgs.b}`), /./);
    // the runtime role reads its own organisation's wallets only, and cannot write them
    const runtime = new Pool({ connectionString: process.env.CLEARLINE_TEST_RUNTIME_URL, max: 1 });
    const rc = await runtime.connect();
    try {
      const asApp = async (orgId: string, text: string) => {
        await rc.query("begin");
        try {
          await rc.query("select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)", [otherAdmin.userId, orgId]);
          return (await rc.query(text)).rows;
        } finally { await rc.query("rollback"); }
      };
      expect((await asApp(orgs.b, "select address from entity_wallets where status = 'active'")).map((r) => r.address)).toEqual([eth]);
      expect(await asApp(orgs.a, "select address from entity_wallets")).toEqual([]);
      await refused(asApp(orgs.b, `insert into entity_wallets (org_id, entity_id, network, address, label) values ('${orgs.b}', 'ENT-B', 'ethereum', '0x${"ef".repeat(20)}', 'x')`), /permission denied/);
      await refused(asApp(orgs.b, "update entity_wallets set label = 'y'"), /permission denied/);
    } finally { rc.release(); await runtime.end(); }
  });

  it("v3 Step 10 (B41): Setup pastes wallets through the detector, lists them, and removes one", async () => {
    const good = `0x${"12".repeat(20)}`;
    const r = await wizard.addWallets(otherAdmin, { entityId: "ENT-B", label: "Customer receipts (fictional)",
      addresses: `${good}\n${good.toUpperCase().replace("0X", "0x")}, TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t 0x123` });
    expect(r.added.map((a) => a.address)).toEqual([good]); // upper-case hex is the same wallet: counted once
    expect(r.duplicates).toBe(1);
    expect(r.problems.map((p) => p.input)).toEqual(["TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", "0x123"]); // a token contract, a short address
    expect(r.problems[0].message).toMatch(/token contract/);
    // only problems: nothing added, every problem said
    await refused(wizard.addWallets(otherAdmin, { entityId: "ENT-B", label: "x", addresses: "0x123" }), /0x123: Ethereum addresses are 0x followed by 40/);
    const view = await wizard.setupView(otherAdmin);
    expect(view.wallets.map((w) => [w.entityId, w.network, w.address, w.label])).toEqual([
      ["ENT-B", "ethereum", good, "Customer receipts (fictional)"], ["ENT-B", "ethereum", `0x${"ab".repeat(20)}`, "Receipts (fictional)"]]);
    await wizard.removeWallet(otherAdmin, { walletId: r.added[0].walletId });
    expect((await wizard.setupView(otherAdmin)).wallets.map((w) => w.address)).toEqual([`0x${"ab".repeat(20)}`]);
    await refused(wizard.removeWallet(otherAdmin, { walletId: r.added[0].walletId }), /Not found/);
    // a non-Admin of the organisation cannot
    const fin = await resolveTenant({ userId: ids["finance@xb1-a.example"], name: "Finance A", email: "finance@xb1-a.example" }, "xb1-merchant-a");
    await refused(wizard.addWallets(fin, { entityId: "ENT-A", label: "x", addresses: good }), /Only an Admin/);
  });

  it("v4 M3b (B217): Import CSV lists each wallet with its own label, and adds nothing when any row is wrong", async () => {
    const e1 = `0x${"56".repeat(20)}`, e2 = `0x${"78".repeat(20)}`;
    const before = await rows(sql`select count(*)::int as n from entity_wallets where org_id = ${orgs.b}`);
    // one bad row refuses the whole file, saying the row
    await refused(wizard.importWalletCsv(otherAdmin, { entityId: "ENT-B", csv: `label,address\nGood (fictional),${e1}\nBad,0x123` }),
      /Nothing was added\. Row 3: Ethereum addresses are 0x followed by 40/);
    expect(await rows(sql`select count(*)::int as n from entity_wallets where org_id = ${orgs.b}`)).toEqual(before);
    const r = await wizard.importWalletCsv(otherAdmin, { entityId: "ENT-B",
      csv: `Chain,Address,Label\nEthereum,${e1},Collections – ETH (fictional)\nEthereum,${e2},"Payouts, ETH (fictional)"\nEthereum,${e1},Collections – ETH (fictional)\n` });
    expect(r.duplicates).toBe(1);
    expect(r.added.map((a) => [a.address, a.label])).toEqual([[e1, "Collections – ETH (fictional)"], [e2, "Payouts, ETH (fictional)"]]);
    expect(await rows(sql`select address, label from entity_wallets where org_id = ${orgs.b} and address in (${e1}, ${e2}) and status = 'active' order by address`))
      .toEqual([{ address: e1, label: "Collections – ETH (fictional)" }, { address: e2, label: "Payouts, ETH (fictional)" }]);
    // each wallet audited as any added wallet
    expect((await rows(sql`select count(*)::int as n from audit_events where org_id = ${orgs.b} and action = 'entity_wallet_added' and entity_id in (select id::text from entity_wallets where address in (${e1}, ${e2}))`))[0].n).toBe(2);
    // the same file again changes nothing (idempotent)
    const again = await wizard.importWalletCsv(otherAdmin, { entityId: "ENT-B", csv: `label,address\nCollections – ETH (fictional),${e1}` });
    expect(again.added[0].walletId).toBe(r.added[0].walletId);
    for (const a of r.added) await wizard.removeWallet(otherAdmin, { walletId: a.walletId });
    // a non-Admin cannot
    const fin = await resolveTenant({ userId: ids["finance@xb1-a.example"], name: "Finance A", email: "finance@xb1-a.example" }, "xb1-merchant-a");
    await refused(wizard.importWalletCsv(fin, { entityId: "ENT-A", csv: `label,address\nX,${e1}` }), /Only an Admin/);
  });

  it("an invitation is rolled back when the email sender refuses it (no invitation nobody was told about)", async () => {
    setEmailSenderForTests({ send: async () => { throw new Error("fictional sender outage"); } });
    await refused(wizard.inviteMember(otherAdmin, { email: "nobody@xb1-b.example", role: "viewer" }), /fictional sender outage/);
    expect((await rows(sql`select count(*)::int as n from org_invitations where email = 'nobody@xb1-b.example'`))[0].n).toBe(0);
    expect((await rows(sql`select count(*)::int as n from audit_events where org_id = ${orgs.b} and action = 'invitation_created'`))[0].n).toBe(0);
  });

  it("the invitation email is queued in the invitation's own transaction: rolled back with it, never without one", async () => {
    // a later failure in the same provisioning transaction takes the queued email with the invitation
    await refused(withProvisioning({ userId: otherAdmin.userId, orgId: otherAdmin.orgId }, async (tx) => {
      await tx.call("prov_invite_member", ["rolledback@xb1-b.example", "viewer", "d".repeat(64), new Date(Date.now() + 86_400_000)]);
      await tx.call("prov_queue_invitation_email", ["rolledback@xb1-b.example", "Invitation", "fictional body"]);
      throw new Error("fictional failure after the email was queued");
    }), /fictional failure/);
    expect(await readOutbox(OWNER_URL, "rolledback@xb1-b.example")).toEqual([]);
    expect((await rows(sql`select count(*)::int as n from org_invitations where email = 'rolledback@xb1-b.example'`))[0].n).toBe(0);
    // the provisioning login cannot queue mail for an address without an invitation created in that transaction
    await refused(asProvisioningLogin("select prov_queue_invitation_email('anyone@elsewhere.example', 'Hello', 'fictional')", { userId: otherAdmin.userId, orgId: otherAdmin.orgId }), /only with an invitation created in the same transaction/);
    await refused(asProvisioningLogin("select prov_queue_invitation_email('twice@xb1-b.example', 'Hello', 'fictional')", {}), /no signed-in user/);
    // nor read the outbox
    await refused(asProvisioningLogin("select * from email_outbox"), /permission denied/);
  });

  it("re-inviting replaces the pending invitation; a revoked or expired token is refused; an existing account joins with its own password", async () => {
    await wizard.inviteMember(otherAdmin, { email: "twice@xb1-b.example", role: "viewer" });
    const first = await lastInvite("twice@xb1-b.example");
    const second = await wizard.inviteMember(otherAdmin, { email: "twice@xb1-b.example", role: "approver" });
    await refused(acceptInvitation({ token: first.token, name: "Twice", password: "a-long-fictional-pass-02" }), /not valid/);
    await wizard.revokeInvitation(otherAdmin, { invitationId: second.invitationId });
    await refused(acceptInvitation({ token: (await lastInvite("twice@xb1-b.example")).token, name: "Twice", password: "a-long-fictional-pass-02" }), /not valid/);
    await refused(wizard.revokeInvitation(admin, { invitationId: second.invitationId }), /setup is finished|no pending invitation/);

    // expired: an invitation written by the owner with a past expiry
    await ownerDb().execute(sql`insert into org_invitations (org_id, email, role, token_sha256, invited_via, created_at, expires_at)
      values (${orgs.b}, 'late@xb1-b.example', 'viewer', ${tokenSha256("E".repeat(43))}, 'cli', now() - interval '4 days', now() - interval '1 day')`);
    await refused(acceptInvitation({ token: "E".repeat(43), name: "Late", password: "a-long-fictional-pass-03" }), /expired/);

    // an existing account (Admin of A) invited to B keeps its password: nothing about the account changes
    const pwBefore = (await rows(sql`select password from accounts where user_id = ${admin.userId}`))[0].password;
    await wizard.inviteMember(otherAdmin, { email: "admin@xb1-a.example", role: "viewer" });
    expect(await acceptInvitation({ token: (await lastInvite("admin@xb1-a.example")).token, password: "ignored-for-existing-1" })).toEqual({ orgSlug: "xb1-merchant-b", role: "viewer", existingUser: true });
    expect((await rows(sql`select password from accounts where user_id = ${admin.userId}`))[0].password).toBe(pwBefore);
    // already a member: a new invitation is refused
    await refused(wizard.inviteMember(otherAdmin, { email: "admin@xb1-a.example", role: "finance" }), /already a member/);
  });
});

describe("the platform console (platform operators, CLEARLINE_PLATFORM_CONSOLE=1)", () => {
  const op = () => ({ userId: ids.operator, name: "Operator", email: "operator@platform.example" });

  it("is not found unless the flag is on AND the user is a platform operator", async () => {
    await refused(requirePlatformOperator(op()), /Not found/);
    process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
    await refused(requirePlatformOperator(op()), /Not found/);
    await refused(platformOrgs({ userId: admin.userId, name: "a", email: "a" }), /Not found/);
    expect(await grantPlatformOperator(ownerDb(), "operator@platform.example")).toMatchObject({ status: "granted" });
    expect(await grantPlatformOperator(ownerDb(), "operator@platform.example")).toMatchObject({ status: "exists" });
    await expect(requirePlatformOperator(op())).resolves.toMatchObject({ userId: ids.operator });
    delete process.env.CLEARLINE_PLATFORM_CONSOLE;
    await refused(requirePlatformOperator(op()), /Not found/);
  });

  it("creates an empty live merchant under a provider and invites its first admin, who accepts and is its Admin", async () => {
    process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
    const r = await createOrganizationAndInvite(op(), { kind: "merchant", slug: "xb1-merchant-c", name: "Fictional Merchant C", timezone: "Asia/Singapore", providerSlug: "xb1-provider", adminEmail: "first@xb1-c.example" });
    expect((await rows(sql`select kind, data_mode, fictional, provider_org_id from organizations where id = ${r.orgId}`))[0]).toEqual({ kind: "merchant", data_mode: "live", fictional: false, provider_org_id: orgs.prov });
    expect((await rows(sql`select version::int as version from org_engine_state where org_id = ${r.orgId}`))[0]).toEqual({ version: 1 });
    await refused(createOrganizationAndInvite(op(), { kind: "merchant", slug: "xb1-merchant-c", name: "Again", timezone: "UTC", adminEmail: "x@xb1-c.example" }), /already used/);
    await refused(createOrganizationAndInvite(op(), { kind: "provider", slug: "xb1-provider-2", name: "P", timezone: "UTC", providerSlug: "xb1-provider", adminEmail: "x@xb1-p.example" }), /only a merchant is served/);
    const listed = (await platformOrgs(op())).find((o) => o.id === r.orgId);
    expect(listed).toMatchObject({ slug: "xb1-merchant-c", kind: "merchant", admins: 0, pendingInvitations: 1, setupFinished: false });

    const { token } = await lastInvite("first@xb1-c.example");
    expect(await acceptInvitation({ token, name: "First Admin C (fictional)", password: "a-long-fictional-pass-04" })).toEqual({ orgSlug: "xb1-merchant-c", role: "admin", existingUser: false });
    await refused(reinviteFirstAdmin(op(), { orgId: r.orgId, adminEmail: "second@xb1-c.example" }), /already has an admin/);
    expect(await rows(sql`select action, actor_user_id = ${ids.operator} as by_operator from audit_events where org_id = ${r.orgId} order by seq`))
      .toEqual([{ action: "organization_created", by_operator: true }, { action: "invitation_created", by_operator: true }, { action: "invitation_accepted", by_operator: false }]);
  });

  it("a provider's first admin is a Provider Admin; revoking the operator closes the console and signs them out", async () => {
    process.env.CLEARLINE_PLATFORM_CONSOLE = "1";
    const r = await createOrganizationAndInvite(op(), { kind: "provider", slug: "xb1-provider-3", name: "Fictional Provider 3", timezone: "UTC", adminEmail: "first@xb1-p3.example" });
    expect(await acceptInvitation({ token: (await lastInvite("first@xb1-p3.example")).token, name: "P3 Admin (fictional)", password: "a-long-fictional-pass-05" })).toMatchObject({ role: "provider_admin" });
    expect(r.kind).toBe("provider");
    expect(await revokePlatformOperator(ownerDb(), "operator@platform.example")).toMatchObject({ status: "revoked" });
    await refused(requirePlatformOperator(op()), /Not found/);
  });
});

describe("the operator's CLI path (schema owner)", () => {
  it("invite-admin invites an organisation's first admin through the email sender, and is refused once it has one", async () => {
    const d = await createMerchant(ownerDb(), { slug: "xb1-merchant-d", name: "Fictional Merchant D", timezone: "UTC" });
    const r = await inviteFirstAdmin(ownerDb(), { orgSlug: "xb1-merchant-d", email: "first@xb1-d.example" });
    expect(r).toMatchObject({ status: "invited", role: "admin", orgId: d.orgId });
    expect(await acceptInvitation({ token: (await lastInvite("first@xb1-d.example")).token, name: "D Admin (fictional)", password: "a-long-fictional-pass-06" })).toMatchObject({ role: "admin" });
    await refused(inviteFirstAdmin(ownerDb(), { orgSlug: "xb1-merchant-d", email: "again@xb1-d.example" }), /already has an admin/);
    await refused(inviteFirstAdmin(ownerDb(), { orgSlug: "xb1-merchant-d", email: "not-an-email" }), /not an email/);
  });
});

describe("invite-only: there is no public sign-up", () => {
  it("every sign-up path is refused before Better Auth, on every method and spelling, and creates nobody", async () => {
    const body = JSON.stringify({ email: "walk-in@xb1.example", password: "a-long-fictional-pass-07", name: "Walk-in" });
    const post = (p: string) => authPOST(new Request(`${ORIGIN}${p}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body }));
    for (const p of ["/api/auth/sign-up/email", "/api/auth/sign-up", "/api/auth/Sign-Up/email", "/api/auth/sign-up%2Femail", "/api/auth/signup/email"]) {
      const res = await post(p);
      expect(res.status, p).toBe(404);
    }
    // a foreign origin gets the same answer (refused before the CSRF check, so nothing about the route is disclosed)
    const foreign = await authPOST(new Request(`${ORIGIN}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body }));
    expect(foreign.status).toBe(404);
    expect((await authGET(new Request(`${ORIGIN}/api/auth/sign-up/email`))).status).toBe(404);
    expect((await rows(sql`select count(*)::int as n from users where email = 'walk-in@xb1.example'`))[0].n).toBe(0);
    // and the library itself has sign-up disabled (the second layer): no source calls its sign-up API
    const src = readFileSync(path.join(__dirname, "../../src/server/auth.ts"), "utf8");
    expect(src).toMatch(/disableSignUp: true/);
  });
});
