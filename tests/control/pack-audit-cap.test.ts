/**
 * B385 against PostgreSQL 16: an evidence pack carries at most PACK_AUDIT_MAX audit events. Before, it read the OLDEST
 * 2000 (`order by seq asc limit 2000`), so on a busy entity the newest events (the month being closed) silently fell out
 * of the pack the accountant keeps. Now it keeps the newest ones, still listed oldest first, and when older events are
 * left out the JSON, CSV and PDF say how many there are in all. Under the cap nothing changes. Test mode · fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { evidencePack, PACK_AUDIT_MAX, packAuditNote } from "../../src/server/merchant-ui";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `pac-key-${++n}-${Date.now()}`;
const ctx = (email: string): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const MONTH = { kind: "month" as const, entityId: "ENT-SG-01", month: "2026-11" };
const json = async (c: TenantContext) => JSON.parse((await evidencePack(c, MONTH, "json")).body as string);

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  await runReconciliation(await ctx("ops@straits-demo.example"), "ENT-SG-01", key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("evidence pack audit trail cap (B385)", () => {
  it("under the cap: every event, no note, the same shape as before", async () => {
    const p = await json(await ctx("finance@straits-demo.example"));
    expect(p.auditTrail.length).toBeGreaterThan(0);
    expect(p.auditTrail.length).toBeLessThan(PACK_AUDIT_MAX);
    expect(p).not.toHaveProperty("auditTrailNote");
    expect(p).not.toHaveProperty("auditTrailTotal");
  });

  it("over the cap: the newest events are kept (oldest first), the total and a note say what was left out", async () => {
    const fin = await ctx("finance@straits-demo.example");
    const org = seed.orgs.sg;
    // older fictional events first, then one marked newest: the old query kept the first 2000 and lost the marker
    await ownerDb().execute(sql`insert into audit_events (org_id, source, action, entity_type, entity_id, summary, at)
      select ${org}, 'server', 'pac_filler', 'merchant_entity', 'ENT-SG-01', 'fictional filler ' || g, now() from generate_series(1, ${PACK_AUDIT_MAX + 5}) g`);
    await ownerDb().execute(sql`insert into audit_events (org_id, source, action, entity_type, entity_id, summary, at)
      values (${org}, 'server', 'pac_newest', 'merchant_entity', 'ENT-SG-01', 'the newest event', now())`);

    const p = await json(fin);
    expect(p.auditTrail).toHaveLength(PACK_AUDIT_MAX);
    const seqs = p.auditTrail.map((a: { seq: number | string }) => Number(a.seq));
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs); // still oldest first
    expect(p.auditTrail.at(-1)).toMatchObject({ action: "pac_newest" });
    expect(p.auditTrailTotal).toBeGreaterThanOrEqual(PACK_AUDIT_MAX + 6);
    expect(p.auditTrailNote).toBe(packAuditNote(PACK_AUDIT_MAX, p.auditTrailTotal));
    expect(p.auditTrailNote).toMatch(/^The newest 2,000 of [\d,]+ audit events are in this pack\./);

    const csv = (await evidencePack(fin, MONTH, "csv")).body as string;
    expect(csv).toContain("audit_note");
    expect(csv).toContain("The newest 2,000 of");
    expect(csv).toContain("the newest event");

    const pdf = (await evidencePack(fin, MONTH, "pdf")).body as Uint8Array;
    expect(Buffer.from(pdf).subarray(0, 5).toString("latin1")).toBe("%PDF-"); // the PDF still renders with the note
  });
});
