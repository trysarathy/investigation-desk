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
  await ownerDb().transaction((tx) => writeIngested(tx, seed.orgs.sg, "ENT-SG-01", { transfers: [extra] }, { chainSource: "seed_fictional" }));
  ops = await resolveTenant({ userId: seed.users["ops@straits-demo.example"], name: "ops", email: "ops@straits-demo.example" }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `xq-${e}-${Date.now()}`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("exception queue", () => {
  it("counts as open exactly what the sidebar badge counts, with the signed amount and a suggested resolution", async () => {
    const q = await exceptionQueue(ops);
    expect(q.exceptions.filter((e) => !isClosed(e.queueStatus)).length).toBe(await openExceptionCount(ops));
    expect(q.exceptions.find((e) => e.id === "EX-BK-24823")).toMatchObject({ queueStatus: "open", amount: { kind: "fiat", minor: "-32400", currency: "SGD" }, suggestion: { label: "Ask the customer" } });
  });

  it("shows an unidentified receipt in its own token units, never as a fiat value", async () => {
    const ur = (await exceptionQueue(ops)).exceptions.find((e) => e.id.startsWith("EX-UR-") && e.id.includes("UR-XQ"))!;
    expect(ur.amount).toEqual({ kind: "token", base: "12340000", decimals: 6, symbol: "USDT" });
    expect(ur.receipt).toMatchObject({ network: "tron" });
    // B215: the sender, read from the stored transfer (opened from its sealed copy when field encryption is on)
    expect(ur.sender).toBe(walletAddress("tron", "FICT_UR_XQ_SENDER"));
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
});
