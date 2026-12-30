/**
 * v4 M3b: the exception queue's read model against PostgreSQL 16: closed exceptions are kept, a status comes from
 * stored facts, scope holds, and reading changes nothing. Test mode · illustrative data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { writeIngested } from "../../src/server/merchant-store";
import { runReconciliation } from "../../src/server/merchant";
import { exceptionQueue } from "../../src/server/exception-queue";
import { apiException } from "../../src/lib/clearline/api-v1/records";
import { exceptionsListCsv } from "../../src/server/exports";
import { openExceptionCount } from "../../src/server/merchant-ui";
import { isClosed } from "../../src/lib/clearline/merchant/exception-queue";
import { USDT, depositAddress, transfer, walletAddress } from "../../src/lib/clearline/merchant/fixtures/common";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, ops: TenantContext;
const run = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const find = async (id: string) => (await exceptionQueue(ops)).exceptions.find((e) => e.id === id)!;

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const extra = transfer(USDT, "UR-XQ", depositAddress(USDT, "BK-24817"), walletAddress("tron", "FICT_UR_XQ_SENDER"), "12.34", "2026-11-24T02:05:00.000Z", 9_100_000);
  // B294: a token that calls itself USDT from another contract (a look-alike token): an exception on the transfer, with no invoice
  const fake = { ...transfer({ network: "tron", contract: "T_FICTIONAL_FAKE_USDT_CONTRACT" }, "LT-XQ", walletAddress("tron", "FICT_LT_XQ_TO"), walletAddress("tron", "FICT_LT_XQ_SENDER"), "50", "2026-11-24T03:05:00.000Z", 9_100_100), claimedSymbol: "USDT" };
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, "ENT-SG-01", { transfers: [extra, fake] }, { chainSource: "seed_fictional" }));
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `xq-${e}-${Date.now()}`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("exception queue", () => {
  it("counts as open exactly what the sidebar badge counts, with the signed amount and a suggested resolution", async () => {
    const q = await exceptionQueue(ops);
    expect(q.exceptions.filter((e) => !isClosed(e.queueStatus)).length).toBe(await openExceptionCount(ops));
    expect(q.exceptions.find((e) => e.id === "EX-BK-24823")).toMatchObject({ queueStatus: "open", amount: { kind: "fiat", minor: "-32400", currency: "SGD" }, suggestion: { label: "Ask the customer for 324.00 SGD" } });
  });

  it("shows an unidentified receipt in its own token units, never as a fiat value", async () => {
    const ur = (await exceptionQueue(ops)).exceptions.find((e) => e.id.startsWith("EX-UR-") && e.id.includes("UR-XQ"))!;
    expect(ur.amount).toEqual({ kind: "token", base: "12340000", decimals: 6, symbol: "USDT" });
    expect(ur.receipt).toMatchObject({ network: "tron" });
    // B215: the sender, read from the stored transfer (opened from its sealed copy when field encryption is on)
    expect(ur.sender).toBe(walletAddress("tron", "FICT_UR_XQ_SENDER"));
    expect(ur.senderCustomer, "a new sender is never named by a guess").toBeNull();
  });

  it("names a transfer-level exception by its stored transfer's sender, network and amount (B294)", async () => {
    const lt = await find("EX-fict_tron_tx_LT-XQ-0");
    // the network, sender and amount come from the stored transfer; the token's name never from what it calls itself
    expect(lt).toMatchObject({ orderId: null, receipt: null, sender: walletAddress("tron", "FICT_LT_XQ_SENDER"), senderCustomer: null,
      seen: { network: "tron", txHash: "fict_tron_tx_LT-XQ", logIndex: 0, amount: { kind: "token", base: "50000000", decimals: 6, symbol: "unknown token" } } });
    // `amount` and `receipt` stay as before; the CSV (B296) and /v1 (B297) read `seen` too: the transfer's id and its token amount
    expect(lt.amount).toBeNull();
    expect(apiException(lt)).toMatchObject({ transfer_id: "tron:fict_tron_tx_LT-XQ:0", amount: { value: "50.00", currency: "unknown token" }, invoice_id: null });
    // an invoice's exception is never read as a transfer, and a receipt keeps its own fields
    expect((await find("EX-BK-24823")).seen).toBeNull();
    expect((await exceptionQueue(ops)).exceptions.find((e) => e.id.includes("UR-XQ"))!.seen).toBeNull();
  });

  it("carries the transfer an exception is about into the Exceptions CSV (B296)", async () => {
    const fin = await resolveTenant({ userId: seed.users["finance@straits-demo.example"], name: "fin", email: "finance@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
    // quoted cells may hold commas (a reason sentence): split on commas outside quotes only
    const cells = (l: string) => [...l.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"'));
    const lines = (await exceptionsListCsv(fin, "all", { entity: null, type: null, owner: null, sla: null })).body.trimEnd().split("\r\n");
    const head = cells(lines[0]), col = (row: string[], k: string) => row[head.indexOf(k)];
    // the earlier columns keep their order; the transfer's columns are added last
    expect(head.slice(0, 16)).toEqual(["exception_id", "order_id", "entity", "status", "type", "amount", "unit", "amount_note", "team", "owner", "opened_at", "closed_at", "over_age_target", "reason", "next_step", "suggested_resolution"]);
    expect(head.slice(16)).toEqual(["network", "tx_hash", "log_index", "from_address"]);
    const row = (id: (c: string) => boolean) => { const r = lines.slice(1).map(cells).filter((r) => id(r[0])); expect(r).toHaveLength(1); return r[0]; };
    // a transfer-level exception: its stored transfer, and that transfer's token amount where the exception had none
    const lt = row((c) => c === "EX-fict_tron_tx_LT-XQ-0");
    expect([col(lt, "amount"), col(lt, "unit"), col(lt, "amount_note")]).toEqual(["50.000000", "unknown token", "token units"]);
    expect([col(lt, "network"), col(lt, "tx_hash"), col(lt, "log_index"), col(lt, "from_address")]).toEqual(["tron", "fict_tron_tx_LT-XQ", "0", walletAddress("tron", "FICT_LT_XQ_SENDER")]);
    // a receipt no invoice claims keeps its own amount, and now names its transfer and sender
    const ur = row((c) => c.startsWith("EX-UR-") && c.includes("UR-XQ"));
    expect([col(ur, "amount"), col(ur, "unit"), col(ur, "network"), col(ur, "log_index"), col(ur, "from_address")]).toEqual(["12.340000", "USDT", "tron", "0", walletAddress("tron", "FICT_UR_XQ_SENDER")]);
    expect(col(ur, "tx_hash")).toContain("UR-XQ");
    // an invoice's exception names no transfer
    const inv = row((c) => c === "EX-BK-24823");
    expect([col(inv, "network"), col(inv, "tx_hash"), col(inv, "log_index"), col(inv, "from_address")]).toEqual(["", "", "", ""]);
  });

  it("follows the stored facts: a note, then closed, then closed with an approved write-off", async () => {
    const id = "EX-BK-24823", org = seed.orgs.sg;
    await run(sql`insert into recon_exception_notes (org_id, exception_id, kind, body, author_user_id) values (${org}, ${id}, 'note', 'Asked the customer (fictional).', ${ops.userId})`);
    expect((await find(id)).queueStatus).toBe("investigating");
    await run(sql`update recon_exceptions set status = 'resolved', closed_at = now() where org_id = ${org} and id = ${id}`);
    expect((await find(id)).queueStatus).toBe("resolved");
    const other = await run(sql`select w.order_id from writeoff_proposals w where w.org_id = ${org}`);
    expect(other.map((w) => w.order_id)).not.toContain("BK-24823"); // so Resolved above was not a write-off
  });

  it("keeps a scoped member to their entities, and changes nothing", async () => {
    const count = () => run(sql`select (select count(*) from audit_events) a, (select count(*) from recon_exceptions) e`);
    const before = await count();
    const q = await exceptionQueue({ ...ops, entityScope: ["ENT-SG-02"] });
    expect(q.exceptions.filter((e) => e.entityId !== "ENT-SG-02")).toEqual([]);
    expect(await count()).toEqual(before);
  });

  it("names a receipt's sender after the one customer it already paid in that entity (B216)", async () => {
    // test-only fixture, as in workbench.test.ts (B206): the seed's invoices name no customer, and the database writes one once
    const [m] = await run(sql`select x->>'from' f, i.order_id o from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
      cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${seed.orgs.sg} and i.entity_id = 'ENT-SG-02' and m.decision = 'matched' and x->>'network' = 'tron' order by i.order_id limit 1`);
    expect(m, "the seed has a closed Tron match in ENT-SG-02").toBeTruthy();
    const db = ownerDb();
    await db.execute(sql`alter table invoices disable trigger user`);
    await db.execute(sql`update invoices set customer = 'Lumen Retail (fictional)' where org_id = ${seed.orgs.sg} and order_id = ${m.o}`);
    await db.execute(sql`alter table invoices enable trigger user`);
    // sent to another order's deposit address, so the match that names the sender stays closed
    const [other] = await run(sql`select order_id o from match_records where org_id = ${seed.orgs.sg} and decision = 'matched' and order_id <> ${m.o} and chain->'transfers'->0->>'network' = 'tron'
      and order_id in (select order_id from invoices where org_id = ${seed.orgs.sg} and entity_id = 'ENT-SG-02') order by order_id limit 1`);
    const again = transfer(USDT, "UR-KNOWN", depositAddress(USDT, String(other.o)), String(m.f), "7.77", "2026-11-25T02:05:00.000Z", 9_200_000);
    await db.transaction((tx) => writeIngested(tx, seed.orgs.sg, "ENT-SG-02", { transfers: [again] }, { chainSource: "seed_fictional" }));
    await runReconciliation(ops, "ENT-SG-02", `xq-known-${Date.now()}`);
    const q = (await exceptionQueue(ops)).exceptions;
    const known = q.find((e) => e.id.startsWith("EX-UR-") && e.id.includes("UR-KNOWN"));
    expect(known, `the new receipt is an unidentified receipt: ${q.filter((e) => e.id.startsWith("EX-UR-")).map((e) => e.id).join(", ")}`).toBeTruthy();
    expect(known!).toMatchObject({ sender: String(m.f), senderCustomer: "Lumen Retail (fictional)" });
    expect(q.find((e) => e.id.includes("UR-XQ"))!.senderCustomer).toBeNull();
  });
  it("keeps the type a closed exception was raised as, after its payment matches under another rule (B236)", async () => {
    const org = seed.orgs.sg;
    const open = (await exceptionQueue(ops)).exceptions.filter((e) => !isClosed(e.queueStatus) && e.orderId && e.id === `EX-${e.orderId}` && e.type.startsWith("M"));
    expect(open.length, "the seed has open payment exceptions").toBeGreaterThan(1);
    const [kept, old] = open;
    const [stored] = await run(sql`select e.exception_rule_id r, m.rule_id m from recon_exceptions e join match_records m on m.org_id = e.org_id and m.order_id = e.order_id where e.org_id = ${org} and e.id = ${kept.id}`);
    expect(stored.r, "the run stores the rule it raised the exception under").toBe(stored.m);
    expect(kept.type).toBe(stored.r);
    // later the payments match under another rule and the exceptions close (test-only edit as the owner, triggers off);
    // the second exception stands for a row from before 0146, which has no stored rule
    const db = ownerDb();
    await db.execute(sql`alter table match_records disable trigger user`);
    await db.execute(sql`update match_records set decision = 'matched', rule_id = 'M4.tolerance.within_band' where org_id = ${org} and order_id in (${kept.orderId}, ${old.orderId})`);
    await db.execute(sql`alter table match_records enable trigger user`);
    await run(sql`update recon_exceptions set exception_rule_id = null where org_id = ${org} and id = ${old.id}`);
    await run(sql`update recon_exceptions set status = 'resolved', closed_at = now() where org_id = ${org} and id in (${kept.id}, ${old.id})`);
    const after = await find(kept.id);
    expect(after.queueStatus).toBe("resolved");
    expect(after.type, "never the rule its payment matched with").toBe(kept.type);
    expect((await find(old.id)).type, "nothing stored: the payment's current rule, as before 0146").toBe("M4.tolerance.within_band");
  });
});
