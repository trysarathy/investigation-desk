/**
 * v3 Step 7: the Close cockpit against PostgreSQL 16 with the Straits seed (fictional). Every invoice of the month is
 * in exactly one bucket; the open count agrees with the open exceptions in the database; an approved write-off moves
 * its invoice to "approved by a person"; another tenant cannot read the entity. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, enrolTestTotp, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { exceptionsView } from "../../src/server/merchant-ui";
import { closeCockpitView, decideWriteoff, proposeWriteoff, runReconciliation } from "../../src/server/merchant";

const SLUG = MERCHANT_SEED_ORGS.sg.slug;
const FIN = "finance@straits-demo.example", APPROVER = "approver@straits-demo.example", OPS = "ops@straits-demo.example";
const MONTH = "2026-11";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const users: Record<string, string> = {};
let n = 0;
const key = () => `cc-key-${++n}-${Date.now()}`;
const ctx = (email: string, slug: string = SLUG): Promise<TenantContext> => resolveTenant({ userId: users[email], name: email, email }, slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const ENTITIES = ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"];

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const u of MERCHANT_SEED_USERS) { users[u.email] = seed.users[u.email]; if (u.role === "admin" || u.role === "approver") await enrolTestTotp(users[u.email]); }
  for (const e of ENTITIES) await runReconciliation(await ctx(OPS), e, key());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("Close cockpit counts", () => {
  it.each(ENTITIES)("%s: every invoice issued in the month is in exactly one bucket", async (entity) => {
    const v = await closeCockpitView(await ctx(FIN), entity, MONTH);
    const [{ off }] = await rows(sql`select utc_offset_minutes as off from merchant_entities where org_id = ${seed.orgs.sg} and id = ${entity}`);
    const inMonth = await rows(sql`select m.order_id from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
      where m.org_id = ${seed.orgs.sg} and i.entity_id = ${entity} and to_char(i.issued_at + make_interval(mins => ${Number(off)}), 'YYYY-MM') = ${MONTH}`);
    const all = [...v.orderIds.system, ...v.orderIds.person, ...v.orderIds.missing, ...v.orderIds.open.filter((id) => !id.startsWith("EX-") && !id.startsWith("CHAIN-REORG-"))];
    expect(inMonth.length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(inMonth.map((r) => String(r.order_id)).sort());
    expect(v.autoMatch.n).toBe(inMonth.length);
    expect(v.autoMatch.matched).toBe(v.completeness.matchedBySystem);
  });

  it("the exceptions by type add up to the open exceptions in the database", async () => {
    const entity = "ENT-SG-01";
    const v = await closeCockpitView(await ctx(FIN), entity, MONTH);
    const ids = v.exceptionsByType.flatMap((g) => g.ids);
    const db = await rows(sql`select e.id from recon_exceptions e where e.org_id = ${seed.orgs.sg} and e.status <> 'resolved'
      and ((e.order_id is null and e.entity_id = ${entity}) or e.order_id = any(${sql.raw(`array[${[...v.orderIds.system, ...v.orderIds.person, ...v.orderIds.open, ...v.orderIds.missing].map((x) => `'${x.replace(/'/g, "''")}'`).join(",") || "''"}]`)}))`);
    expect([...ids].sort()).toEqual(db.map((r) => String(r.id)).sort());
    expect(v.exceptionsByType.reduce((s, g) => s + g.count, 0)).toBe(ids.length);
    for (const g of v.exceptionsByType) expect(g.label.length).toBeGreaterThan(2);
    expect(v.lastRunAt).not.toBeNull();
  });

  it("an approved write-off moves its invoice to approved by a person", async () => {
    const [w] = await rows(sql`select w.id, w.order_id from writeoff_proposals w join invoices i on i.org_id = w.org_id and i.order_id = w.order_id
      where w.org_id = ${seed.orgs.sg} and w.status = 'proposed' order by w.id limit 1`);
    expect(w).toBeDefined();
    const [{ entity_id: entity }] = await rows(sql`select entity_id from invoices where org_id = ${seed.orgs.sg} and order_id = ${String(w.order_id)}`);
    const [{ month }] = await rows(sql`select to_char(i.issued_at + make_interval(mins => e.utc_offset_minutes), 'YYYY-MM') as month from invoices i join merchant_entities e on e.org_id = i.org_id and e.id = i.entity_id where i.org_id = ${seed.orgs.sg} and i.order_id = ${String(w.order_id)}`);
    const before = await closeCockpitView(await ctx(FIN), String(entity), String(month));
    expect(before.orderIds.person).not.toContain(String(w.order_id));
    const req = await proposeWriteoff(await ctx(FIN), String(w.id), key());
    await decideWriteoff(await ctx(APPROVER), req.body.requestId, { decision: "approve", reason: "Fictional test approval", payloadSha256: req.body.payloadSha256 }, key());
    const after = await closeCockpitView(await ctx(FIN), String(entity), String(month));
    expect(after.orderIds.person).toContain(String(w.order_id));
    expect(after.completeness.approvedByPerson).toBe(before.completeness.approvedByPerson + 1);
  });

  it("the inbox names each exception with the cockpit's type, so a cockpit row opens exactly its exceptions", async () => {
    const entity = "ENT-SG-01";
    const v = await closeCockpitView(await ctx(FIN), entity, MONTH);
    const inbox = (await exceptionsView(await ctx(FIN))).exceptions.filter((e) => e.entityId === entity);
    expect(v.exceptionsByType.length).toBeGreaterThan(0);
    for (const g of v.exceptionsByType) expect(inbox.filter((e) => e.type === g.type && g.ids.includes(e.id)).map((e) => e.id).sort()).toEqual(g.ids);
  });

  it("refuses a bad month and an entity of another tenant", async () => {
    await expect(closeCockpitView(await ctx(FIN), "ENT-SG-01", "2026-13x")).rejects.toMatchObject({ status: 422 });
    const ae = MERCHANT_SEED_USERS.find((u) => u.org === "ae");
    if (ae) await expect(closeCockpitView(await ctx(ae.email, MERCHANT_SEED_ORGS.ae.slug), "ENT-SG-01", MONTH)).rejects.toMatchObject({ status: 404 });
  });

  it("B279: an open exception on a transfer no invoice claims (a look-alike address) is named by its own rule, on the Overview and in the inbox", async () => {
    const entity = "ENT-SG-01", id = "EX-0xb279lookalike:0";
    await ownerDb().execute(sql`insert into recon_exceptions (org_id, id, order_id, owner_role, reason, next_step, status, opened_at, entity_id, exception_rule_id)
      values (${seed.orgs.sg}, ${id}, null, 'Treasury', 'A tiny transfer from a look-alike of a known payer (fictional).', 'Investigate', 'open', now(), ${entity}, 'M1.identity.address_poisoning')`);
    const v = await closeCockpitView(await ctx(FIN), entity, MONTH);
    const g = v.exceptionsByType.find((x) => x.ids.includes(id));
    expect([g?.type, g?.label]).toEqual(["M1.identity.address_poisoning", "Look-alike address"]);
    expect(v.exceptionsByType.some((x) => x.type === "unknown")).toBe(false);
    const inbox = (await exceptionsView(await ctx(FIN))).exceptions;
    expect(inbox.find((e) => e.id === id)?.type).toBe("M1.identity.address_poisoning");
  });
});
