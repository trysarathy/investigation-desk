/**
 * v4 B157 against PostgreSQL 16: Posting rules sign-off "Export CSV". Finance, an Approver or an Admin; audited with the
 * version and both hashes; exporting signs nothing. Fictional seed only. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { AccessDenied, resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { postingRulesSigned } from "../../src/server/posting-rules";
import { postingRulesCatalogue } from "../../src/lib/clearline/merchant/posting-rules";
import { POSTING_RULES_CSV_HEADER } from "../../src/lib/clearline/merchant/posting-rules-csv";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const SLUG = MERCHANT_SEED_ORGS.sg.slug;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Posting rules Export CSV (B157)", () => {
  it("is the version on screen, audited with the version and both hashes, and signs nothing", async () => {
    const { postingRulesCsv } = await import("../../src/server/posting-rules-csv");
    const cat = postingRulesCatalogue();
    const fin = await ctx("finance@straits-demo.example");
    const r = await postingRulesCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe(POSTING_RULES_CSV_HEADER.join(","));
    expect(r.rows).toBe(lines.length - 1);
    expect(r.rows).toBeGreaterThan(cat.patterns.length);
    expect(r.fileName).toBe(`clearline-posting-rules-${cat.version}.csv`);
    for (const l of lines.slice(1)) expect(l.startsWith(`${cat.version},${cat.sha256},`)).toBe(true);
    const [rec] = await rows(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`);
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "posting_rules", version: cat.version, catalogueSha256: cat.sha256, counts: { rows: r.rows }, sha256: r.sha256 });
    expect(await postingRulesSigned(seed.orgs.sg)).toBe(false);
    expect(await rows(sql`select 1 from posting_rules_signatures where org_id = ${seed.orgs.sg}`)).toHaveLength(0);
  });
  it("an Approver and an Admin may export; Payment Operations is refused; the route needs a session", async () => {
    const { postingRulesCsv } = await import("../../src/server/posting-rules-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/posting-rules/route");
    for (const e of ["approver@straits-demo.example", "admin@straits-demo.example"]) expect((await postingRulesCsv(await ctx(e))).rows).toBeGreaterThan(0);
    await expect(postingRulesCsv(await ctx("ops@straits-demo.example"))).rejects.toSatisfy((e: unknown) => e instanceof AccessDenied && (e as AccessDenied).status === 403);
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/posting-rules"));
    expect([401, 403]).toContain(res.status);
  });
});
