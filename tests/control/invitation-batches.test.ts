/**
 * v1/email-access part C (drizzle/0097) against PostgreSQL 16: a platform operator invites ONE person to SEVERAL
 * organisations (live organisations and sample companies), a role in each, with one email / one link. Each
 * organisation keeps its own ordinary pending invitation (batch_id); accepting the link accepts them all with the
 * effects and audit of a single acceptance; the batch table is invisible to the runtime role. Fictional data only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase, withProvisioning } from "../../src/server/db/provisioning";
import { setEmailSenderForTests } from "../../src/server/email";
import { lastInvitation, readOutbox } from "../support/email-outbox";
import { createUser, grantMembership } from "../../src/server/admin";
import { createMerchant, createProvider } from "../../src/server/merchant-setup";
import { membershipsFor, resolveTenant } from "../../src/server/tenant";
import { acceptInvitation, tokenSha256 } from "../../src/server/onboarding/invitations";
import { acceptAnyInvitation, invitePerson, inviteTargets } from "../../src/server/onboarding/batch";
import { grantPlatformOperator } from "../../src/server/onboarding/operator";
import { inviteMemberByLink, revokeMemberInvitation } from "../../src/server/onboarding/members";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning; scripts/db/setup-local.sh with a 5th password)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
process.env.CLEARLINE_EMAIL_SENDER = "outbox";
const OWNER_URL = process.env.CLEARLINE_TEST_OWNER_URL!;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, re: RegExp, what?: string) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`, what).toMatch(new RegExp(re.source, "i")); return e; }
  throw new Error(`expected a refusal ${re}${what ? ` (${what})` : ""}`);
}
const NOT_VALID = /^This invitation link is not valid \(it was used, replaced, revoked or has expired\)\.$/;
async function neutral(p: Promise<unknown>, what: string) {
  try { await p; } catch (e) { expect((e as Error).message, what).toMatch(NOT_VALID); expect((e as { status?: number }).status, what).toBe(403); return; }
  throw new Error(`expected the neutral refusal (${what})`);
}

const ids: Record<string, string> = {};
const orgs: Record<string, string> = {};
const op = () => ({ userId: ids.operator, name: "Operator (fictional)", email: "operator@xc-platform.example" });
const on = () => { process.env.CLEARLINE_PLATFORM_CONSOLE = "1"; };

beforeAll(async () => {
  await resetBlank();
  const db = ownerDb();
  orgs.live = (await createMerchant(db, { slug: "xc-wool-world", name: "Wool World Pty Ltd", timezone: "Australia/Sydney" })).orgId;
  orgs.live2 = (await createMerchant(db, { slug: "xc-coats", name: "CoatsRUs Pte Ltd", timezone: "Asia/Singapore" })).orgId;
  orgs.provider = (await createProvider(db, { slug: "xc-dragon-bank", name: "Dragon Bank", timezone: "Asia/Singapore" })).orgId;
  orgs.sample = (await createMerchant(db, { slug: "xc-sample", name: "Sample company (fictional)", timezone: "Asia/Singapore" })).orgId;
  orgs.rc5 = (await createMerchant(db, { slug: "xc-old-sample", name: "Kangaroo National Bank sample", timezone: "Asia/Singapore" })).orgId;
  await db.execute(sql`update organizations set data_mode = 'sample_company' where id = ${orgs.sample}`);
  await db.execute(sql`update organizations set data_mode = 'sample' where id = ${orgs.rc5}`);
  ids.operator = await createUser(db, { email: "operator@xc-platform.example", name: "Operator (fictional)", password: PASSWORD });
  await grantPlatformOperator(db, "operator@xc-platform.example");
  ids.admin = await createUser(db, { email: "admin@xc-wool.example", name: "Admin (fictional)", password: PASSWORD });
  await grantMembership(db, { orgSlug: "xc-wool-world", email: "admin@xc-wool.example", role: "admin" });
}, 120_000);
afterEach(() => { setEmailSenderForTests(undefined); process.env.CLEARLINE_EMAIL_SENDER = "outbox"; delete process.env.CLEARLINE_PLATFORM_CONSOLE; });
afterAll(async () => { await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("who may invite to several organisations", () => {
  it("only a platform operator, with the console on; anyone else gets the not-found answer, and the database re-checks", async () => {
    const body = { email: "x1@xc.example", organisations: [{ orgId: orgs.live, role: "viewer" as const }] };
    await refused(invitePerson(op(), body), /not found/, "console off");
    on();
    const admin = { userId: ids.admin, name: "Admin", email: "admin@xc-wool.example" };
    await refused(invitePerson(admin, body), /not found/, "an org Admin is not an operator");
    await refused(inviteTargets(admin), /not found/);
    // the database refuses a non-operator calling the function directly through the provisioning login
    await refused(withProvisioning({ userId: ids.admin }, (tx) => tx.call("prov_platform_invite_person", ["x1@xc.example", [{ org_id: orgs.live, role: "viewer" }], "a".repeat(64), new Date(Date.now() + 3600_000)])), /only a platform operator/);
    await refused(withProvisioning({}, (tx) => tx.call("prov_platform_invite_targets", [])), /only a platform operator/);
    expect((await rows(sql`select count(*)::int as n from org_invitations where email = 'x1@xc.example'`))[0].n).toBe(0);
  });

  it("the runtime role can neither call the functions nor see the batches (no grant; RLS forced with no policy)", async () => {
    const runtime = new Pool({ connectionString: process.env.CLEARLINE_TEST_RUNTIME_URL, max: 1 });
    const jobs = new Pool({ connectionString: process.env.CLEARLINE_TEST_JOBS_URL, max: 1 });
    try {
      await refused(runtime.query("select * from org_invitation_batches"), /permission denied/);
      await refused(jobs.query("select * from org_invitation_batches"), /permission denied/);
      await refused(runtime.query("select * from prov_platform_invite_targets()"), /permission denied/);
      await refused(runtime.query("select * from prov_accept_invitation_batch('x', 'x', 'x', 'x')"), /permission denied/);
      await refused(runtime.query("select * from prov_platform_invite_person('x@x.example', '[]'::jsonb, 'x', now())"), /permission denied/);
    } finally { await runtime.end(); await jobs.end(); }
    expect(await rows(sql`select relrowsecurity as rls, relforcerowsecurity as forced, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c where relname = 'org_invitation_batches'`)).toEqual([{ rls: true, forced: true, policies: 0 }]);
    for (const role of ["clearline_runtime", "clearline_jobs", "clearline_provisioning", "clearline_app"]) {
      expect((await rows(sql`select has_table_privilege(${role}, 'org_invitation_batches', 'SELECT') as s, has_table_privilege(${role}, 'org_invitation_batches', 'INSERT') as i`))[0], role).toEqual({ s: false, i: false });
    }
  });
});

describe("the operator invites one person to several organisations", () => {
  it("lists live organisations and sample companies only (sample companies first)", async () => {
    on();
    const t = await inviteTargets(op());
    expect(t.map((o) => o.slug)).toEqual(["xc-sample", "xc-coats", "xc-dragon-bank", "xc-wool-world"]);
    expect(t.find((o) => o.slug === "xc-sample")).toMatchObject({ dataMode: "sample_company", kind: "merchant" });
    expect(t.find((o) => o.slug === "xc-dragon-bank")).toMatchObject({ dataMode: "live", kind: "provider" });
  });

  it("validates every organisation and every role for its kind; all or nothing", async () => {
    on();
    const go = (organisations: { orgId: string; role: string }[], email = "x2@xc.example") => invitePerson(op(), { email, organisations: organisations as never });
    await refused(go([{ orgId: orgs.provider, role: "viewer" }]), /Provider Admin or Provider Ops/);
    await refused(go([{ orgId: orgs.live, role: "provider_ops" }]), /a role in Wool World Pty Ltd \(a merchant\)/);
    await refused(go([{ orgId: orgs.live, role: "auditor" }]), /invalid|role/i);
    await refused(go([{ orgId: orgs.rc5, role: "viewer" }]), /no such live organisation or sample company/);
    await refused(go([{ orgId: "00000000-0000-4000-8000-000000000000", role: "viewer" }]), /no such live organisation or sample company/);
    await refused(go([{ orgId: orgs.live, role: "viewer" }, { orgId: orgs.live, role: "finance" }]), /listed twice/);
    await refused(go([]), /at least one organisation/);
    await refused(go([{ orgId: orgs.live, role: "viewer" }], "admin@xc-wool.example"), /already a member of Wool World Pty Ltd/);
    // a valid row before an invalid one is rolled back with it
    await refused(go([{ orgId: orgs.live2, role: "viewer" }, { orgId: orgs.provider, role: "finance" }]), /Provider Admin or Provider Ops/);
    expect((await rows(sql`select count(*)::int as n from org_invitations where email = 'x2@xc.example'`))[0].n).toBe(0);
    expect((await rows(sql`select count(*)::int as n from org_invitation_batches`))[0].n).toBe(0);
    // and the database refuses the same directly (role for the kind; expiry within 7 days)
    const call = (orgsJson: unknown, exp = new Date(Date.now() + 3600_000)) => withProvisioning({ userId: ids.operator }, (tx) => tx.call("prov_platform_invite_person", ["x2@xc.example", orgsJson, "b".repeat(64), exp]));
    await refused(call([{ org_id: orgs.provider, role: "viewer" }]), /Provider Admin or Provider Ops/);
    await refused(call([{ org_id: orgs.live, role: "viewer" }], new Date(Date.now() + 8 * 86400_000)), /expires within 7 days/);
    await refused(call({ org_id: orgs.live }), /organisations is a list/);
  });

  it("one email names every organisation and role; one pending row per organisation with the batch id; earlier pending revoked; audited in each", async () => {
    on();
    // an earlier pending single invitation of the same person to Wool World (its Admin's members page)
    const adminCtx = await resolveTenant({ userId: ids.admin, name: "Admin", email: "admin@xc-wool.example" }, "xc-wool-world");
    delete process.env.CLEARLINE_EMAIL_SENDER;
    const earlier = await inviteMemberByLink(adminCtx, { email: "pat@xc.example", role: "finance" });
    process.env.CLEARLINE_EMAIL_SENDER = "outbox";
    const r = await invitePerson(op(), { email: "Pat@XC.example", organisations: [{ orgId: orgs.sample, role: "viewer" }, { orgId: orgs.live, role: "viewer" }, { orgId: orgs.provider, role: "provider_ops" }] });
    expect(r.delivery).toBe("email");
    expect(r.organisations.map((o) => [o.name, o.role])).toEqual([["Sample company (fictional)", "viewer"], ["Wool World Pty Ltd", "viewer"], ["Dragon Bank", "provider_ops"]]);
    const inv = await rows(sql`select i.org_id, i.role, i.status, i.batch_id, i.invited_via, i.invited_by, i.token_sha256, i.expires_at, b.expires_at as batch_expires
      from org_invitations i join org_invitation_batches b on b.id = i.batch_id where i.email = 'pat@xc.example' order by i.created_at`);
    expect(inv).toHaveLength(3);
    expect(new Set(inv.map((x) => x.batch_id))).toEqual(new Set([r.batchId]));
    expect(inv.every((x) => x.status === "pending" && x.invited_via === "platform" && x.invited_by === ids.operator)).toBe(true);
    expect(inv.every((x) => String(x.expires_at) === String(x.batch_expires))).toBe(true);
    expect(new Set(inv.map((x) => x.token_sha256)).size).toBe(3);
    expect((await rows(sql`select status from org_invitations where id = ${earlier.invitationId}`))[0].status).toBe("revoked");
    // one email, every organisation and role, the batch token only (its SHA-256 alone is stored)
    const mails = (await readOutbox(OWNER_URL, "pat@xc.example")).filter((m) => m.kind === "invitation");
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe("You are invited to 3 organisations on Clearline");
    for (const line of ["- Sample company (fictional) as Viewer (a sample company: fictional data)", "- Wool World Pty Ltd as Viewer", "- Dragon Bank as Provider Ops"]) expect(mails[0].text).toContain(line);
    const { token } = await lastInvitation(OWNER_URL, "pat@xc.example");
    expect((await rows(sql`select count(*)::int as n from org_invitation_batches where token_sha256 = ${tokenSha256(token)}`))[0].n).toBe(1);
    expect((await rows(sql`select count(*)::int as n from org_invitations where token_sha256 = ${tokenSha256(token)}`))[0].n).toBe(0);
    // audited in each organisation, by the operator
    const audit = await rows(sql`select org_id, actor_user_id, details->>'batchId' as batch from audit_events where action = 'invitation_created' and details->>'batchId' = ${r.batchId} order by org_id`);
    expect(audit.map((a) => a.org_id).sort()).toEqual([orgs.sample, orgs.live, orgs.provider].sort());
    expect(audit.every((a) => a.actor_user_id === ids.operator)).toBe(true);
    // a batch row is never accepted on its own (its token is derived; no 43-character token hashes to it)
    await neutral(acceptInvitation({ token, name: "Pat", password: "correct horse battery" }), "the batch token is not a single invitation");
    // the members page of each organisation lists it as an ordinary pending invitation
    expect((await rows(sql`select count(*)::int as n from org_invitations where org_id = ${orgs.live} and email = 'pat@xc.example' and status = 'pending'`))[0].n).toBe(1);
  });

  it("with no email sender, the operator gets the one link once (never stored)", async () => {
    on();
    delete process.env.CLEARLINE_EMAIL_SENDER;
    const r = await invitePerson(op(), { email: "lee@xc.example", organisations: [{ orgId: orgs.sample, role: "viewer" }, { orgId: orgs.live2, role: "approver" }] });
    expect(r.delivery).toBe("link");
    const link = (r as { link?: string }).link!;
    const token = /#token=([A-Za-z0-9_-]{43})$/.exec(link)![1];
    expect((await rows(sql`select count(*)::int as n from audit_events where summary like ${`%${token}%`} or details::text like ${`%${token}%`}`))[0].n).toBe(0);
    expect(await readOutbox(OWNER_URL, "lee@xc.example")).toEqual([]);
  });
});

describe("accepting a multi-organisation invitation", () => {
  it("creates every membership with its role, audits each like a single acceptance, and lands in the sample company", async () => {
    const { token } = await lastInvitation(OWNER_URL, "pat@xc.example");
    const before = await rows(sql`select id, org_id, role from org_invitations where email = 'pat@xc.example' and status = 'pending' order by org_id`);
    const r = await acceptAnyInvitation({ token, name: "Pat (fictional)", password: "correct horse battery staple" });
    expect(r.existingUser).toBe(false);
    expect(r.landing).toBe("xc-sample");
    expect(r.organisations!.map((o) => [o.slug, o.role, o.dataMode]).sort()).toEqual([["xc-dragon-bank", "provider_ops", "live"], ["xc-sample", "viewer", "sample_company"], ["xc-wool-world", "viewer", "live"]]);
    const [u] = await rows(sql`select id from users where email = 'pat@xc.example'`);
    const ms = await membershipsFor({ userId: String(u.id), name: "Pat", email: "pat@xc.example" });
    expect(ms.map((m) => [m.slug, m.role, m.dataMode]).sort()).toEqual([["xc-dragon-bank", "provider_ops", "live"], ["xc-sample", "viewer", "sample_company"], ["xc-wool-world", "viewer", "live"]]);
    const after = await rows(sql`select id, status, accepted_user_id from org_invitations where id in ${sql.raw(`(${before.map((b) => `'${b.id}'`).join(",")})`)}`);
    expect(after.every((x) => x.status === "accepted" && x.accepted_user_id === u.id)).toBe(true);
    const audit = await rows(sql`select org_id, actor_user_id, details from audit_events where action = 'invitation_accepted' and details->>'userId' = ${String(u.id)} order by org_id`);
    expect(audit).toHaveLength(3);
    for (const a of audit) {
      const b = before.find((x) => x.org_id === a.org_id)!;
      expect(a.actor_user_id).toBe(u.id);
      expect(a.details).toMatchObject({ invitationId: b.id, userId: u.id, role: b.role, existingUser: false });
    }
    // the new person signs in with the password (one account, every organisation)
    expect((await rows(sql`select count(*)::int as n from accounts where user_id = ${String(u.id)} and provider_id = 'credential'`))[0].n).toBe(1);
  });

  it("used, expired, revoked and unknown links all get the same neutral refusal", async () => {
    const { token } = await lastInvitation(OWNER_URL, "pat@xc.example");
    await neutral(acceptAnyInvitation({ token }), "used");
    await neutral(acceptAnyInvitation({ token: "A".repeat(43) }), "unknown");
    on();
    // revoked: every row of the batch revoked by each organisation's Admin
    const r = await invitePerson(op(), { email: "rev@xc.example", organisations: [{ orgId: orgs.live, role: "viewer" }] });
    const rev = await lastInvitation(OWNER_URL, "rev@xc.example");
    const adminCtx = await resolveTenant({ userId: ids.admin, name: "Admin", email: "admin@xc-wool.example" }, "xc-wool-world");
    await revokeMemberInvitation(adminCtx, { invitationId: r.organisations[0].invitationId });
    await neutral(acceptAnyInvitation({ token: rev.token, name: "Rev", password: "correct horse battery staple" }), "revoked");
    // expired: the batch's expiry has passed (moved back as the owner, with the checks off for the test only)
    await invitePerson(op(), { email: "old@xc.example", organisations: [{ orgId: orgs.live2, role: "viewer" }, { orgId: orgs.sample, role: "viewer" }] });
    const old = await lastInvitation(OWNER_URL, "old@xc.example");
    const db = ownerDb();
    for (const tb of ["org_invitation_batches", "org_invitations"]) await db.execute(sql`alter table ${sql.identifier(tb)} disable trigger user`);
    try {
      await db.execute(sql`alter table org_invitation_batches drop constraint org_invitation_batches_expiry_chk`);
      await db.execute(sql`alter table org_invitations drop constraint org_invitations_expiry_chk`);
      await db.execute(sql`update org_invitation_batches set expires_at = now() - interval '1 minute' where token_sha256 = ${tokenSha256(old.token)}`);
      await db.execute(sql`update org_invitations set expires_at = now() - interval '1 minute' where email = 'old@xc.example'`);
      await neutral(acceptAnyInvitation({ token: old.token, name: "Old", password: "correct horse battery staple" }), "expired");
      await db.execute(sql`delete from org_invitations where email = 'old@xc.example'`);
      await db.execute(sql`delete from org_invitation_batches where token_sha256 = ${tokenSha256(old.token)}`);
    } finally {
      await db.execute(sql`alter table org_invitation_batches add constraint org_invitation_batches_expiry_chk CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days')`).catch(() => undefined);
      await db.execute(sql`alter table org_invitations add constraint org_invitations_expiry_chk CHECK (expires_at > created_at AND expires_at <= created_at + interval '14 days')`).catch(() => undefined);
      for (const tb of ["org_invitation_batches", "org_invitations"]) await db.execute(sql`alter table ${sql.identifier(tb)} enable trigger user`);
    }
    expect((await rows(sql`select count(*)::int as n from users where email in ('rev@xc.example', 'old@xc.example')`))[0].n).toBe(0);
  });

  it("a row accepted or revoked elsewhere is skipped; the rest of the batch still works for an existing account", async () => {
    on();
    const r = await invitePerson(op(), { email: "admin@xc-wool.example", organisations: [{ orgId: orgs.sample, role: "viewer" }, { orgId: orgs.live2, role: "finance" }] });
    const { token } = await lastInvitation(OWNER_URL, "admin@xc-wool.example");
    // CoatsRUs's row is revoked (e.g. by its Admin); the sample company's stays pending
    await ownerDb().execute(sql`update org_invitations set status = 'revoked', closed_at = now() where id = ${r.organisations[1].invitationId}`);
    const a = await acceptAnyInvitation({ token });
    expect(a.existingUser).toBe(true);
    expect(a.organisations!.map((o) => o.slug)).toEqual(["xc-sample"]);
    expect(a.landing).toBe(null); // only the sample company came from this batch (the home route decides on every membership)
    const ms = await membershipsFor({ userId: ids.admin, name: "Admin", email: "admin@xc-wool.example" });
    expect(ms.map((m) => [m.slug, m.role]).sort()).toEqual([["xc-sample", "viewer"], ["xc-wool-world", "admin"]]);
    // the batch's id never changes on a row; the batch itself is append-only
    await refused(ownerDb().execute(sql`update org_invitations set batch_id = null where id = ${r.organisations[0].invitationId}`), /batch never changes|closed invitation/);
    await refused(ownerDb().execute(sql`delete from org_invitation_batches where id = ${r.batchId}`), /append-only/);
  });
});
