/**
 * v1/ledger-grade part 3 against PostgreSQL 16: single-use evidence (UTXO-style). A run records what each closing
 * payment and tied batch consumes (evidence_consumptions, drizzle/0091); a re-run on the same data consumes nothing new;
 * evidence another payment holds is refused as an exception in plain words, with an audit event; a split must sum
 * exactly (server and database); the database itself refuses a second full consumption, an inexact split, a change or a
 * delete; and one organisation never reads or writes another's rows. Fictional data (case 1, Straits Demo).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { runReconciliation } from "../../src/server/merchant";
import { heldForRun, recordEvidenceSplit } from "../../src/server/evidence-ledger";
import { createUser, grantMembership } from "../../src/server/admin";
import { loadReconcileInput } from "../../src/server/merchant-store";
import { OUTSIDE_SCOPE_CONSUMER } from "../../src/lib/clearline/merchant/evidence-use";
import { RULE_SET_VERSION } from "../../src/server/runs";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let n = 0;
const key = () => `ev-key-${++n}-${Date.now()}`;
const ENT = "ENT-SG-01";
const TRANSFER = "tron|fict_tron_tx_24817|0";
const BANK = "BL-SG-1125-01";
const SLUG = { sg: MERCHANT_SEED_ORGS.sg.slug, ae: MERCHANT_SEED_ORGS.ae.slug };
const ctx = (email: string, org: keyof typeof SLUG): Promise<TenantContext> => resolveTenant({ userId: seed.users[email], name: email, email }, SLUG[org]);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = (c: TenantContext, q: ReturnType<typeof sql>) => withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => tx.execute(q));
async function refuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected a refusal ${re}`);
}
const active = (orgId: string) => rows(sql`select evidence_kind as k, evidence_key as key, consumer_kind as ck, consumer_id as c, share, amount::text as a, run_id
  from evidence_consumptions where org_id = ${orgId} and entity_id = ${ENT} and released_at is null order by evidence_kind, evidence_key, consumer_id`);
const decisionOf = async (orgId: string, orderId: string) => (await rows(sql`select decision, rule_id from match_records where org_id = ${orgId} and order_id = ${orderId}`))[0];
const ownerInsert = (orgId: string, entityId: string, kind: string, k: string, amount: string, consumer: string, share = "whole", part = amount) =>
  sql`insert into evidence_consumptions (org_id, entity_id, evidence_kind, evidence_key, evidence_amount, share, consumer_kind, consumer_id, amount, run_id)
      values (${orgId}, ${entityId}, ${kind}, ${k}, ${amount}::numeric, ${share}, 'payment', ${consumer}, ${part}::numeric, ${randomUUID()})`;

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("a run consumes evidence once", () => {
  it("reuse: a chain transfer a payment of another entity already holds is refused, as an exception in plain words and an audit event", async () => {
    const sg = seed.orgs.sg;
    await ownerDb().execute(ownerInsert(sg, "ENT-SG-02", "chain_transfer", TRANSFER, "999000000", "BK-25101"));
    const ops = await ctx("ops@straits-demo.example", "sg");
    const r = (await runReconciliation(ops, ENT, key())).body;
    expect(r.changed).toBe(true);
    expect(await decisionOf(sg, "BK-24817")).toEqual({ decision: "exception", rule_id: "M5.evidence.single_use" });
    const [ex] = await rows(sql`select owner_role, reason, next_step, status from recon_exceptions where org_id = ${sg} and id = 'EX-BK-24817'`);
    expect(ex).toMatchObject({ owner_role: "Payment Operations", status: "open",
      reason: "This chain transfer (tron fict_tron_tx_24817 log 0) already settles BK-25101. Evidence is used once, so it cannot also settle BK-24817." });
    expect(String(ex.next_step)).toMatch(/record an exact split of it between them/);
    const audit = await rows(sql`select entity_type, entity_id, summary, details from audit_events where org_id = ${sg} and action = 'merchant_evidence_reuse_refused'`);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity_type: "merchant_payment", entity_id: "BK-24817", summary: ex.reason });
    expect(audit[0].details).toMatchObject({ evidenceKind: "chain_transfer", evidenceKey: TRANSFER, reason: "already_consumed", heldBy: [{ kind: "payment", id: "BK-25101" }] });
    // the refused payment consumes nothing; the batch still consumes its bank line
    expect((await active(sg)).map((x) => [x.k, x.c])).toEqual([["bank_line", "B-1124-001"]]);
    await ownerDb().execute(sql`update evidence_consumptions set released_at = now() where org_id = ${sg} and entity_id = 'ENT-SG-02'`);
  });

  it("with the evidence free again the payment closes and consumes its transfer and settlement line; a re-run consumes nothing new", async () => {
    const sg = seed.orgs.sg;
    const ops = await ctx("ops@straits-demo.example", "sg");
    await runReconciliation(ops, ENT, key(), { ruleSetVersion: `${RULE_SET_VERSION}-evidence-1` });
    expect(await decisionOf(sg, "BK-24817")).toEqual({ decision: "matched_with_difference", rule_id: "M4.tolerance.within_band" });
    expect((await rows(sql`select status from recon_exceptions where org_id = ${sg} and id = 'EX-BK-24817'`))[0].status).toBe("resolved");
    const first = await active(sg);
    expect(first.map((x) => [x.k, x.key, x.ck, x.c, x.share, x.a])).toEqual([
      ["bank_line", BANK, "settlement_batch", "B-1124-001", "whole", "596124"],
      ["chain_transfer", TRANSFER, "payment", "BK-24817", "whole", "999000000"],
      ["settlement_batch_line", "B-1124-001|payment|PP-24817", "payment", "BK-24817", "whole", "134865"],
    ]);
    const total = async () => Number((await rows(sql`select count(*)::int as n from evidence_consumptions where org_id = ${sg}`))[0].n);
    const before = await total();
    // the same data under another rule-set version re-decides every open payment: consuming again for the SAME payment is not a reuse
    const again = (await runReconciliation(ops, ENT, key(), { ruleSetVersion: `${RULE_SET_VERSION}-evidence-2` })).body;
    expect(again.changed).toBe(true);
    expect(await active(sg)).toEqual(first);
    expect(await total()).toBe(before);
    // and the same data under the same version writes nothing at all
    expect((await runReconciliation(ops, ENT, key(), { ruleSetVersion: `${RULE_SET_VERSION}-evidence-2` })).body.status).toBe("no_change");
    expect(await total()).toBe(before);
    expect((await rows(sql`select count(*)::int as n from audit_events where org_id = ${sg} and action = 'merchant_evidence_reuse_refused'`))[0].n).toBe(1);
  });
});

describe("the database refuses a double consumption on its own", () => {
  it("a second full consumption of a held transfer, in any entity, names the holder", async () => {
    await refuses(ownerDb().execute(ownerInsert(seed.orgs.sg, "ENT-SG-02", "chain_transfer", TRANSFER, "999000000", "BK-25101")),
      /EVIDENCE_ALREADY_CONSUMED: This chain transfer \(tron\|fict_tron_tx_24817\|0\) already settles BK-24817/);
    const ops = await ctx("ops@straits-demo.example", "sg");
    await refuses(as(ops, ownerInsert(seed.orgs.sg, ENT, "bank_line", BANK, "596124", "BK-24823")), /EVIDENCE_ALREADY_CONSUMED: This bank line \(BL-SG-1125-01\) already settles batch B-1124-001/);
  });
  it("a consumption is never changed or deleted, only released once", async () => {
    const ops = await ctx("ops@straits-demo.example", "sg");
    await refuses(as(ops, sql`update evidence_consumptions set consumer_id = 'BK-24823' where evidence_key = ${TRANSFER}`), /permission denied|IMMUTABLE/);
    await refuses(as(ops, sql`delete from evidence_consumptions where evidence_key = ${TRANSFER}`), /permission denied/);
    await refuses(ownerDb().execute(sql`delete from evidence_consumptions where org_id = ${seed.orgs.sg}`), /append-only/);
    await refuses(ownerDb().execute(sql`update evidence_consumptions set released_at = now(), released_by = 'x' where org_id = ${seed.orgs.sg} and released_at is not null`), /IMMUTABLE/);
  });
  it("split parts must sum exactly: at commit (deferred) and never above the amount (immediately)", async () => {
    const db = ownerDb();
    const sg = seed.orgs.sg;
    const k = "tron|fict_split_tx|0";
    // exact: two parts summing to the amount commit
    await db.transaction(async (tx) => {
      await tx.execute(ownerInsert(sg, ENT, "chain_transfer", k, "1000", "BK-24823", "part", "400"));
      await tx.execute(ownerInsert(sg, ENT, "chain_transfer", k, "1000", "BK-24830", "part", "600"));
    });
    expect((await rows(sql`select sum(amount)::text as s from evidence_consumptions where org_id = ${sg} and evidence_key = ${k} and released_at is null`))[0].s).toBe("1000");
    // short: one part alone fails at commit
    await refuses(db.transaction(async (tx) => { await tx.execute(ownerInsert(sg, ENT, "chain_transfer", "tron|fict_split_tx|1", "1000", "BK-24823", "part", "400")); }),
      /EVIDENCE_SPLIT_NOT_EXACT/);
    await refuses(db.transaction(async (tx) => {
      await tx.execute(ownerInsert(sg, ENT, "chain_transfer", "tron|fict_split_tx|2", "1000", "BK-24823", "part", "400"));
      await tx.execute(ownerInsert(sg, ENT, "chain_transfer", "tron|fict_split_tx|2", "1000", "BK-24830", "part", "599"));
    }), /EVIDENCE_SPLIT_NOT_EXACT/);
    // over: refused at once; and a whole consumption of split evidence is refused
    await refuses(db.execute(ownerInsert(sg, ENT, "chain_transfer", k, "1000", "BK-24836", "part", "1")), /EVIDENCE_SPLIT_NOT_EXACT|EVIDENCE_ALREADY_CONSUMED/);
    await refuses(db.execute(ownerInsert(sg, ENT, "chain_transfer", k, "1000", "BK-24836")), /EVIDENCE_ALREADY_CONSUMED: This chain transfer \(tron\|fict_split_tx\|0\) already settles BK-24823, BK-24830/);
    // releasing only one part of a split fails at commit (a split is released as a whole)
    await refuses(db.execute(sql`update evidence_consumptions set released_at = now(), released_by = 'test' where org_id = ${sg} and evidence_key = ${k} and consumer_id = 'BK-24823'`), /EVIDENCE_SPLIT_NOT_EXACT/);
    await db.execute(sql`update evidence_consumptions set released_at = now(), released_by = 'test' where org_id = ${sg} and evidence_key = ${k}`);
  });
});

describe("a person's exact split", () => {
  it("refuses parts that do not sum exactly, and evidence held by anyone else", async () => {
    const ops = await ctx("ops@straits-demo.example", "sg");
    await refuses(recordEvidenceSplit(ops, ENT, { evidenceKind: "chain_transfer", evidenceKey: TRANSFER, reason: "Customer paid two orders in one transfer",
      parts: [{ consumerKind: "payment", consumerId: "BK-24817", amount: "500000000" }, { consumerKind: "payment", consumerId: "BK-24823", amount: "498999999" }] }, key()),
    /sum to 998999999, not to the evidence amount 999000000/);
    await refuses(recordEvidenceSplit(ops, ENT, { evidenceKind: "chain_transfer", evidenceKey: TRANSFER, reason: "Customer paid two orders in one transfer",
      parts: [{ consumerKind: "payment", consumerId: "BK-24823", amount: "500000000" }, { consumerKind: "payment", consumerId: "BK-24830", amount: "499000000" }] }, key()),
    /already settles BK-24817/);
  });
  it("records an exact split; the engine then honours each named part only for exactly what its payment uses", async () => {
    const sg = seed.orgs.sg;
    const ops = await ctx("ops@straits-demo.example", "sg");
    const r = await recordEvidenceSplit(ops, ENT, { evidenceKind: "chain_transfer", evidenceKey: TRANSFER, reason: "Customer paid two orders in one transfer",
      parts: [{ consumerKind: "payment", consumerId: "BK-24817", amount: "500000000" }, { consumerKind: "payment", consumerId: "BK-24823", amount: "499000000" }] }, key());
    expect(r.body).toMatchObject({ evidenceAmount: "999000000", released: 1 });
    expect((await active(sg)).filter((x) => x.k === "chain_transfer").map((x) => [x.c, x.share, x.a])).toEqual([["BK-24817", "part", "500000000"], ["BK-24823", "part", "499000000"]]);
    expect((await rows(sql`select summary from audit_events where org_id = ${sg} and action = 'merchant_evidence_split_recorded'`))[0].summary)
      .toBe("This chain transfer (tron|fict_tron_tx_24817|0) split between BK-24817 (500000000), BK-24823 (499000000)");
    // BK-24817's match uses the whole transfer, which is more than its named part: refused, never stretched
    await runReconciliation(ops, ENT, key(), { ruleSetVersion: `${RULE_SET_VERSION}-evidence-3` });
    expect(await decisionOf(sg, "BK-24817")).toEqual({ decision: "exception", rule_id: "M5.evidence.single_use" });
    expect(String((await rows(sql`select reason from recon_exceptions where org_id = ${sg} and id = 'EX-BK-24817'`))[0].reason))
      .toBe("This chain transfer (tron fict_tron_tx_24817 log 0) is split: the part named for BK-24817 is 500000000, but it would use 999000000. A part is never stretched to cover more.");
    // the split rows are a person's: a run never releases them
    expect((await active(sg)).filter((x) => x.k === "chain_transfer")).toHaveLength(2);
  });
  it("a role that may not reconcile cannot record a split", async () => {
    const approver = await ctx("approver@straits-demo.example", "sg");
    await refuses(recordEvidenceSplit(approver, ENT, { evidenceKind: "bank_line", evidenceKey: BANK, reason: "not allowed here",
      parts: [{ consumerKind: "settlement_batch", consumerId: "B-1124-001", amount: "1" }, { consumerKind: "settlement_batch", consumerId: "B-X", amount: "596123" }] }, key()), /does not allow/);
  });
});

describe("row-level security", () => {
  it("another organisation never reads, writes, releases or asks about these rows", async () => {
    const sg = seed.orgs.sg;
    const other = await ctx("ops@dunehaven-demo.example", "ae");
    const mine = await ctx("ops@straits-demo.example", "sg");
    expect(Number((await as(mine, sql`select count(*)::int as n from evidence_consumptions`)).rows[0].n)).toBeGreaterThan(0);
    expect((await as(other, sql`select count(*)::int as n from evidence_consumptions where org_id = ${sg}`)).rows[0].n).toBe(0);
    expect((await as(other, sql`select count(*)::int as n from evidence_held_elsewhere('ENT-AE-03', array['chain_transfer'], array[${TRANSFER}])`)).rows[0].n).toBe(0);
    await refuses(as(other, ownerInsert(sg, ENT, "chain_transfer", "tron|fict_other|0", "5", "BK-1")), /row-level security|violates/);
    const upd = await as(other, sql`update evidence_consumptions set released_at = now(), released_by = 'x' where org_id = ${sg} returning id`);
    expect(upd.rows).toHaveLength(0);
    expect(Number((await rows(sql`select count(*)::int as n from evidence_consumptions where org_id = ${sg} and released_by = 'x'`))[0].n)).toBe(0);
  });
  it("within the organisation, evidence held in another entity is visible to the run only as a holder, never by id outside the member's scope", async () => {
    const mine = await ctx("ops@straits-demo.example", "sg");
    const res = await as(mine, sql`select consumer_id from evidence_held_elsewhere('ENT-SG-02', array['bank_line'], array[${BANK}])`);
    expect(res.rows).toEqual([{ consumer_id: "B-1124-001" }]);
  });
  it("a member scoped to another entity sees none of these rows, and their holder only as one outside their entities", async () => {
    const email = "ops-two@straits-demo.example";
    const userId = await createUser(ownerDb(), { email, name: "Scoped ops (fictional)", password: PASSWORD });
    await grantMembership(ownerDb(), { orgSlug: SLUG.sg, email, role: "payment_ops", entities: ["ENT-SG-02"] });
    const scoped = await resolveTenant({ userId, name: email, email }, SLUG.sg);
    expect(scoped.entityScope).toEqual(["ENT-SG-02"]);
    expect((await as(scoped, sql`select count(*)::int as n from evidence_consumptions where entity_id = ${ENT}`)).rows[0].n).toBe(0);
    expect((await as(scoped, sql`select consumer_id from evidence_held_elsewhere('ENT-SG-02', array['bank_line'], array[${BANK}])`)).rows).toEqual([{ consumer_id: null }]);
    const held = await withTenant({ userId: scoped.userId, orgId: scoped.orgId }, async (tx) => {
      const input = await loadReconcileInput(tx, scoped.orgId, "ENT-SG-02");
      return heldForRun(tx, scoped.orgId, "ENT-SG-02", { ...input, bankLines: [...input.bankLines, { ...input.bankLines[0], bankLineId: BANK }] }, new Set());
    });
    expect(held.filter((h) => h.evidenceKey === BANK).map((h) => [h.consumerId, h.reDecided])).toEqual([[OUTSIDE_SCOPE_CONSUMER, false]]);
  });
});
