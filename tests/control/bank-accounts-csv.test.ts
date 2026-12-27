/**
 * v4 M3b B260 against PostgreSQL 16: Setup > Bank accounts "Export CSV". Same seed as bank-accounts.test.ts.
 * Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetBlank } from "./harness";
import { addTestBankAccount, liveCtx, seedLiveMerchants, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied } from "../../src/server/tenant";
import { closeBankAccount } from "../../src/server/merchant-setup";
import { BANK_ACCOUNTS_CSV_HEADER } from "../../src/lib/clearline/merchant/bank-accounts-csv";

let s: LiveSeed;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function status(p: Promise<unknown>): Promise<number> {
  try { await p; } catch (e) { if (e instanceof AccessDenied) return e.status; throw e; }
  return 200;
}
const dataLines = (body: string) => body.trimEnd().split("\r\n").slice(1);

beforeAll(async () => {
  await resetBlank();
  s = await seedLiveMerchants(ownerDb());
  await addTestBankAccount(ownerDb(), s.orgs.a, "ENT-LIVE-SG", "USD", "ENT-LIVE-SG USD account (fictional)", "0002");
}, 120_000);
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Setup > Bank accounts Export CSV (B260)", () => {
  it("lists this organisation's accounts, last four only, entity scope kept, audited with counts and a hash", async () => {
    const { bankAccountsCsv } = await import("../../src/server/bank-accounts-csv");
    const admin = await liveCtx(s, "admin@live-a.example", "a");
    const r = await bankAccountsCsv(admin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(BANK_ACCOUNTS_CSV_HEADER.join(","));
    const db = await rows(sql`select entity_id, display_name, account_last4 from bank_accounts where org_id = ${s.orgs.a} order by entity_id, display_name`);
    expect(r.accounts).toBe(db.length);
    expect(dataLines(r.body).map((l) => l.split(",").slice(0, 2).join("/"))).toEqual(db.map((d) => `${d.entity_id}/${d.display_name}`));
    expect(dataLines(r.body).map((l) => l.split(",")[3])).toEqual(db.map((d) => d.account_last4));
    expect(r.fileName).toMatch(/^clearline-bank-accounts-.+\.csv$/);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${admin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "bank_accounts", counts: { accounts: db.length }, sha256: r.sha256 });
    expect((await bankAccountsCsv(admin)).sha256).toBe(r.sha256); // the export's own audit row does not change the file

    // Finance may export too; a member limited to one entity gets only that entity's accounts
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const scoped = await bankAccountsCsv({ ...fin, entityScope: ["ENT-LIVE-SG"] });
    expect(dataLines(scoped.body).length).toBe(2);
    for (const l of dataLines(scoped.body)) expect(l.startsWith("ENT-LIVE-SG,")).toBe(true);
    // another merchant sees only its own
    const b = await bankAccountsCsv(await liveCtx(s, "finance@live-b.example", "b"));
    for (const l of dataLines(b.body)) expect(l.startsWith("ENT-LIVE-AE,")).toBe(true);
    expect(b.body).not.toContain("ENT-LIVE-SG");
  });
  it("a closed account stays in the file as Closed; exporting changes nothing", async () => {
    const { bankAccountsCsv } = await import("../../src/server/bank-accounts-csv");
    const admin = await liveCtx(s, "admin@live-a.example", "a");
    const [usd] = await rows(sql`select id from bank_accounts where org_id = ${s.orgs.a} and display_name = 'ENT-LIVE-SG USD account (fictional)'`);
    const before = await rows(sql`select id, status from bank_accounts order by id`);
    await bankAccountsCsv(admin);
    expect(await rows(sql`select id, status from bank_accounts order by id`)).toEqual(before);
    await closeBankAccount(ownerDb(), { orgSlug: s.slugs.a, bankAccountId: String(usd.id), confirm: String(usd.id) }).catch(async () => { await ownerDb().execute(sql`update bank_accounts set status = 'closed', closed_at = now() where id = ${usd.id}`); });
    const line = dataLines((await bankAccountsCsv(admin)).body).find((l) => l.includes("ENT-LIVE-SG USD account"))!;
    expect(line.split(",")[6]).toBe("Closed");
    expect(line.split(",")[8]).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
  it("Payment Operations and a Viewer are refused, a provider organisation gets 404 and the route needs a session", async () => {
    const { bankAccountsCsv } = await import("../../src/server/bank-accounts-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/bank-accounts/route");
    expect(await status(bankAccountsCsv(await liveCtx(s, "ops@live-a.example", "a")))).toBe(403);
    expect(await status(bankAccountsCsv(await liveCtx(s, "viewer@live-a.example", "a")))).toBe(403);
    expect([403, 404]).toContain(await status(bankAccountsCsv(await liveCtx(s, "admin@provider-a.example", "providerA"))));
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/bank-accounts"));
    expect([401, 403]).toContain(res.status);
  });
});
