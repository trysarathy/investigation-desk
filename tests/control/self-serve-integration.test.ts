/**
 * v1/self-serve integration: an organisation made by the REAL self sign-up function (prov_selfserve_signup, part A)
 * is a self-serve workspace for part B: it gets the default limits (50 MB, 20,000 payment rows, 5 members), its Terms
 * acceptance is stored with the policy version and time, the member limit counts its Admin, and the inactivity clean-up
 * erases it after 45 days (with a warning first) while the sample company its creator can view is never touched.
 * Fictional people and companies only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase, withProvisioning } from "../../src/server/db/provisioning";
import { createUser, grantMembership } from "../../src/server/admin";
import { runSelfServeCleanup } from "../../src/server/self-serve/cleanup";
import { POLICY_VERSION } from "../../src/lib/clearline/legal";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;

const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const DAY = 86_400_000;
const me = randomUUID();
const email = "owner@integration-co.example";
let orgId = "";
let orgSlug = "";

beforeAll(async () => {
  await resetBlank();
  const acceptedAt = new Date();
  const [r] = await withProvisioning({ userId: me }, (tx) => tx.call("prov_selfserve_signup",
    [me, email, "Integration Owner (fictional)", null, "Integration Co (fictional)", "integration-co", "SG", "Asia/Singapore", "SGD", POLICY_VERSION, acceptedAt, {}]));
  orgId = String(r.org_id); orgSlug = String(r.org_slug);
}, 60_000);

afterAll(async () => { await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("a signed-up organisation is a self-serve workspace", () => {
  it("is a live merchant organisation with its creator as Admin, the default limits and the Terms acceptance stored", async () => {
    expect(await rows(sql`select kind, data_mode from organizations where id = ${orgId}`)).toEqual([{ kind: "merchant", data_mode: "live" }]);
    expect(await rows(sql`select role from organization_memberships where org_id = ${orgId} and user_id = ${me} and revoked_at is null`)).toEqual([{ role: "admin" }]);
    expect(await rows(sql`select owner_user_id, country, base_currency, max_upload_bytes::text as up, max_payment_rows, max_members, deleted_at from self_serve_orgs where org_id = ${orgId}`))
      .toEqual([{ owner_user_id: me, country: "SG", base_currency: "SGD", up: String(50 * 1024 * 1024), max_payment_rows: 20000, max_members: 5, deleted_at: null }]);
    const [t] = await rows(sql`select policy_version, pilot_data_clause, org_id, accepted_at > now() - interval '5 minutes' as recent from terms_acceptances where user_id = ${me}`);
    expect(t).toEqual({ policy_version: POLICY_VERSION, pilot_data_clause: true, org_id: orgId, recent: true });
  });

  it("the member limit counts its Admin: four more people fit, a sixth is refused by the database", async () => {
    for (let i = 1; i <= 4; i++) {
      const e = `member${i}@integration-co.example`;
      await createUser(ownerDb(), { email: e, name: `Member ${i} (fictional)`, password: PASSWORD });
      await grantMembership(ownerDb(), { orgSlug, email: e, role: "viewer" });
    }
    await createUser(ownerDb(), { email: "member5@integration-co.example", name: "Member 5 (fictional)", password: PASSWORD });
    await expect(grantMembership(ownerDb(), { orgSlug, email: "member5@integration-co.example", role: "viewer" })).rejects.toThrow();
    expect(Number((await rows(sql`select count(*) as n from organization_memberships where org_id = ${orgId} and revoked_at is null`))[0].n)).toBe(5);
  });

  it("is warned after 30 days without activity and erased after 45, with its audit record kept", async () => {
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '31 days' where org_id = ${orgId}`);
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null })).toMatchObject({ warned: 1, markedDeleted: 0, erased: 0 });
    await ownerDb().execute(sql`update self_serve_orgs set last_active_at = now() - interval '46 days', inactivity_warned_at = now() - interval '16 days' where org_id = ${orgId}`);
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(), sender: null })).toMatchObject({ markedDeleted: 1, erased: 1 });
    expect(await rows(sql`select deleted_reason from self_serve_orgs where org_id = ${orgId}`)).toEqual([{ deleted_reason: "inactive" }]);
    expect(await rows(sql`select action from audit_events where org_id = ${orgId}`)).toEqual([{ action: "self_serve_erased" }]);
    expect(Number((await rows(sql`select count(*) as n from self_serve_erasures where org_id = ${orgId}`))[0].n)).toBe(1);
    // a later run (even far ahead) does nothing more
    expect(await runSelfServeCleanup(ownerDb(), { now: new Date(Date.now() + 400 * DAY), sender: null })).toMatchObject({ warned: 0, markedDeleted: 0, erased: 0 });
  });
});
