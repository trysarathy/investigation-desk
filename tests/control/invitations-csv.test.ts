/**
 * v4 M3b B252 against PostgreSQL 16: Admin > Pending invitations "Export CSV". Same set-up as invite-links.test.ts.
 * Fictional organisations and people only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetBlank } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { closeProvisioningDatabase } from "../../src/server/db/provisioning";
import { createUser, grantMembership } from "../../src/server/admin";
import { createMerchant } from "../../src/server/merchant-setup";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { inviteMemberByLink, membersView, revokeMemberInvitation } from "../../src/server/onboarding/members";
import { INVITATIONS_CSV_HEADER } from "../../src/lib/clearline/merchant/invitations-csv";

if (!process.env.CLEARLINE_TEST_PROVISIONING_URL) throw new Error("BLOCKED: set CLEARLINE_TEST_PROVISIONING_URL (clearline_provisioning; scripts/db/setup-local.sh with a 5th password)");
process.env.DATABASE_PROVISIONING_URL = process.env.CLEARLINE_TEST_PROVISIONING_URL;
delete process.env.CLEARLINE_EMAIL_SENDER; // the link is returned once; never written anywhere
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const c: Record<string, TenantContext> = {};
const links: string[] = [];

beforeAll(async () => {
  await resetBlank();
  const db = ownerDb();
  await createMerchant(db, { slug: "ic-merchant-a", name: "Fictional Merchant IC-A", timezone: "Asia/Singapore" });
  await createMerchant(db, { slug: "ic-merchant-b", name: "Fictional Merchant IC-B", timezone: "Asia/Dubai" });
  const orgA = (await rows(sql`select id from organizations where slug = 'ic-merchant-a'`))[0].id as string;
  await db.execute(sql`insert into merchant_entities (org_id, id, name, functional_currency, ledger, timezone) values (${orgA}, 'ENT-IC-1', 'Fictional Entity IC', 'SGD', 'none', 'Asia/Singapore')`);
  for (const [key, email, slug, role] of [["admin", "admin@ic-a.example", "ic-merchant-a", "admin"], ["finance", "finance@ic-a.example", "ic-merchant-a", "finance"],
    ["scoped", "scoped-admin@ic-a.example", "ic-merchant-a", "admin"], ["adminB", "admin@ic-b.example", "ic-merchant-b", "admin"]] as const) {
    const id = await createUser(db, { email, name: `${key} (fictional)`, password: PASSWORD });
    await grantMembership(db, { orgSlug: slug, email, role, ...(key === "scoped" ? { entities: ["ENT-IC-1"] } : {}) });
    c[key] = await resolveTenant({ userId: id, name: key, email }, slug);
  }
  for (const [email, role] of [["new-finance@ic-a.example", "finance"], ["new-approver@ic-a.example", "approver"], ["gone@ic-a.example", "viewer"]] as const) {
    const r = await inviteMemberByLink(c.admin, { email, role }) as { link?: string; invitationId: string };
    if (r.link) links.push(r.link);
    if (email === "gone@ic-a.example") await revokeMemberInvitation(c.admin, { invitationId: r.invitationId });
  }
  await inviteMemberByLink(c.adminB, { email: "other@ic-b.example", role: "finance" });
}, 120_000);
afterAll(async () => { await closeProvisioningDatabase(); await closeDatabase(); await closeOwner(); });

describe("Admin > Pending invitations Export CSV (B252)", () => {
  it("holds the table's rows in its order, only this organisation's, never the link, and is audited with counts and a hash", async () => {
    const { invitationsCsv } = await import("../../src/server/invitations-csv");
    const shown = (await membersView(c.admin)).invitations!;
    expect(shown.map((i) => i.email).sort()).toEqual(["new-approver@ic-a.example", "new-finance@ic-a.example"]);
    const r = await invitationsCsv(c.admin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(INVITATIONS_CSV_HEADER.join(","));
    expect(r.invitations).toBe(shown.length);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(shown.map((i) => i.email));
    const fin = lines.find((l) => l.startsWith("new-finance@"))!.split(",");
    expect(fin.slice(1, 3)).toEqual(["Finance", "Pending invitation"]);
    expect(new Date(fin[3]).toISOString()).toBe(fin[3]);
    expect(lines.find((l) => l.startsWith("new-approver@"))!.split(",")[1]).toBe("Approver");
    // a revoked invitation and another organisation's are not in the file; nor is any link or token
    expect(r.body).not.toContain("gone@ic-a.example");
    expect(r.body).not.toContain("other@ic-b.example");
    for (const l of links) expect(r.body).not.toContain(l.split("#token=")[1]);
    expect(r.body).not.toContain("token");
    expect(r.fileName).toBe("clearline-invitations-ic-merchant-a.csv");
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${c.admin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(c.admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "invitations", counts: { invitations: 2 }, sha256: r.sha256 });
    expect((await invitationsCsv(c.admin)).sha256).toBe(r.sha256); // the export's own audit row does not change the file
  });
  it("Finance and an Admin limited to some entities are refused; no provisioning connection is not-found; the route needs a session", async () => {
    const { invitationsCsv } = await import("../../src/server/invitations-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/invitations/route");
    expect(await status(invitationsCsv(c.finance))).toBe(403);
    expect(await status(invitationsCsv(c.scoped))).toBe(403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/invitations"));
    expect([401, 403]).toContain(res.status);
    await closeProvisioningDatabase();
    const saved = process.env.DATABASE_PROVISIONING_URL;
    delete process.env.DATABASE_PROVISIONING_URL;
    try { expect(await status(invitationsCsv(c.admin))).toBe(404); } finally { process.env.DATABASE_PROVISIONING_URL = saved; }
  });
});
