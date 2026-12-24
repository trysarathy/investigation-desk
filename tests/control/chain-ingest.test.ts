/**
 * v4 M1 part 2 (drizzle/0120): the continuous chain reader's store against PostgreSQL 16, read through the real viem
 * adapter from a fictional chain (never the network). Position, transfers and audit entries are saved together; a chain
 * change leaves its history behind; the database refuses edits, deletes and a second worker. Fictional data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { FakeChain, WALLET, txHash } from "../clearline/chain-ingest/fake-chain";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { StreamMovedError } from "../../src/lib/clearline/chain-ingest/model";
import { syncStream } from "../../src/lib/clearline/chain-ingest/sync";
import { pgIngestStore, runDueChainSyncs, streamSwitchOn, syncRetryMs } from "../../src/server/chain-ingest";
import { closeDatabase } from "../../src/server/db/client";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";

const BASE = 8453;
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
const users: Record<string, string> = {};
let ops: TenantContext, wallet = "", entity = "";
const ctx = (email: string) => resolveTenant({ userId: users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = (c: TenantContext, q: ReturnType<typeof sql>) => withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => tx.execute(q));
async function refused(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected a refusal ${re}`);
}
const run = async (chain: FakeChain, store?: Awaited<ReturnType<typeof pgIngestStore>>) =>
  syncStream(chain.source(), store ?? await pgIngestStore(ops, wallet, BASE), { address: WALLET, startBlock: 10n, finalDepth: 20, headLag: 2n, maxSpan: 16n });
const HUGE = 123_456_789_012_345_678_901_234_567n;
const chain = new FakeChain(60).pay(20, "keep", 250_000_001n).pay(50, "moves", HUGE).pay(51, "gone", 7n);

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const u of MERCHANT_SEED_USERS) users[u.email] = seed.users[u.email];
  ops = await ctx("ops@straits-demo.example");
  entity = String((await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.sg} order by id limit 1`))[0].id);
  wallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'base', ${WALLET}, 'Receipts, Base (fictional)') returning id`))[0].id);
});
afterAll(async () => { await closeDatabase(); await closeJobs(); await closeOwner(); });

describe("the saved stream", () => {
  it("saves the position and exact amounts, with the sender and raw log sealed too", async () => {
    expect(await run(chain)).toMatchObject({ added: 3, caughtUp: true });
    const [e] = await rows(sql`select amount_base_units::text as a, final, from_address_enc, raw_enc, raw from chain_events where tx_hash = ${txHash("moves")}`);
    expect(e).toMatchObject({ a: HUGE.toString(), final: false });
    expect(String(e.from_address_enc)).toMatch(/^ce1\./);
    expect(String(e.raw_enc)).toMatch(/^ce1\./);
    const back = await (await pgIngestStore(ops, wallet, BASE)).active(0n, 100n);
    expect(back.find((x) => x.txHash === txHash("moves"))).toMatchObject({ amountBaseUnits: HUGE, blockNumber: 50n, raw: { transactionHash: txHash("moves"), blockNumber: "50" } });
    expect(await run(chain)).toMatchObject({ added: 0 });
    expect((await rows(sql`select count(*)::int as n from chain_events`))[0].n).toBe(3);
  });

  it("the second read makes a transfer final", async () => {
    chain.finalizedAt = 40;
    expect(await run(chain)).toMatchObject({ finalised: 1 });
    expect(await rows(sql`select tx_hash from chain_events where final`)).toEqual([{ tx_hash: txHash("keep") }]);
  });

  it("a chain change rolls back, keeps the history, and joins the hash-chained audit log", async () => {
    chain.reorg(45, "b").pay(52, "moves", HUGE).grow(4);
    const r = await run(chain);
    expect(r.rolledBack).toBe(2);
    const kept = await rows(sql`select block_number::int as b, rolled_back_at is not null as gone from chain_events where tx_hash = ${txHash("moves")} order by block_number`);
    expect(kept).toEqual([{ b: 50, gone: true }, { b: 52, gone: false }]);
    expect(await rows(sql`select final, rolled_back_at from chain_events where tx_hash = ${txHash("keep")}`)).toEqual([{ final: true, rolled_back_at: null }]);
    const [a] = await rows(sql`select entity_id, summary, details from audit_events where org_id = ${seed.orgs.sg} and action = 'chain_reorg_rolled_back'`);
    expect(a).toMatchObject({ entity_id: wallet, details: { chainId: BASE, entityId: entity, transfers: 2, finalTransfers: 0 } });
    expect(String(a.summary)).not.toContain("0x");
    const [v] = await rows(sql`select entries::int as n, first_break from audit_chain_verify(${seed.orgs.sg}::uuid)`);
    expect(v.first_break).toBeNull();
    expect(Number(v.n)).toBeGreaterThan(0);
  });

  it("of two workers one saves; the other writes nothing", async () => {
    chain.grow(10).pay(70, "race", 9n);
    const stores = await Promise.all([pgIngestStore(ops, wallet, BASE), pgIngestStore(ops, wallet, BASE)]);
    const s = (await stores[0].load())!;
    const change = { expectVersion: s.version, state: { ...s, version: s.version + 1 }, add: [], rollBack: [], finalise: [], audit: [] };
    const r = await Promise.allSettled(stores.map((x) => x.commit(change)));
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(StreamMovedError);
    expect(await run(chain)).toMatchObject({ added: 1 });
  });

  it("a change that cannot be saved whole is not saved at all", async () => {
    const store = await pgIngestStore(ops, wallet, BASE), s = (await store.load())!;
    await refused(store.commit({ expectVersion: s.version, state: { ...s, version: s.version + 1 }, add: [], rollBack: [`${BASE}|${txHash("nobody")}|0`], finalise: [], audit: [] }), /not there/);
    expect((await store.load())!.version).toBe(s.version);
  });
});

describe("what the database refuses", () => {
  it("edits, deletes, a second live copy, skipped versions, and un-finishing", async () => {
    await refused(as(ops, sql`update chain_events set amount_base_units = 1`), /permission denied/);
    await refused(as(ops, sql`delete from chain_events`), /permission denied/);
    await refused(rows(sql`update chain_events set amount_base_units = 1 where tx_hash = ${txHash("keep")}`), /never changes/);
    await refused(rows(sql`delete from chain_events`), /refused/);
    await refused(as(ops, sql`update chain_events set final = false where tx_hash = ${txHash("keep")}`), /only stops being final when it is rolled back/);
    await refused(as(ops, sql`update chain_streams set version = version + 2`), /one version at a time/);
    await refused(as(ops, sql`update chain_streams set start_block = 1`), /permission denied/);
    await refused(as(ops, sql`update chain_events set rolled_back_at = null where tx_hash = ${txHash("moves")}`), /chain_events_live_uq/);
  });

  it("a stream for another entity, and a Base wallet through the setup path", async () => {
    await refused(as(ops, sql`insert into chain_streams (org_id, entity_id, wallet_id, chain_id, version, start_block, cursor_block, final_block, head_block, checkpoints) values (${ops.orgId}, 'ENT-OTHER', ${wallet}, 1, 1, 1, 1, 1, 1, '[]')`), /active wallet of its own entity|foreign key/);
    const def = String((await rows(sql`select pg_get_functiondef('prov_add_entity_wallet(text,text,text,text)'::regprocedure) as d`))[0].d);
    expect(def).toContain("network is ethereum, tron or solana");
  });
});

it("another organisation sees nothing, and a role that cannot reconcile cannot open a stream", async () => {
  const other = await withTenant({ userId: users["ops@dunehaven-demo.example"], orgId: seed.orgs.ae }, (tx) => tx.execute(sql`select count(*)::int as n from chain_events`));
  expect((other.rows[0] as { n: number }).n).toBe(0);
  await refused(ctx("approver@straits-demo.example").then((c) => pgIngestStore(c, wallet, BASE)), /does not allow/);
});

describe("the scheduled pass", () => {
  const T0 = Date.UTC(2027, 0, 5);
  const pass = (c: FakeChain, at: number, more = {}) => runDueChainSyncs(jobsDb(), { source: c.source(), clock: () => at, deadline: at + 1, ...more });
  const tried = async () => (await rows(sql`select failures, error, next_try_at from chain_stream_tries where wallet_id = ${wallet}`))[0];

  it("is off unless live reads and the Base switch are both on, and refused in tests", async () => {
    for (const env of [{}, { CLEARLINE_CHAIN_LIVE: "1", BASE_RPC_URL: "https://rpc.example.test" }, { CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_BASE: "1" }, { CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://rpc.example.test" }]) {
      expect(await runDueChainSyncs(jobsDb(), { env })).toBeNull();
    }
    await expect(runDueChainSyncs(jobsDb(), { env: { CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://rpc.example.test", VITEST: "true" } })).rejects.toThrow("refused in tests");
  });

  it("reads live workspaces only: a sample one never reads the chain", async () => {
    await rows(sql`update organizations set data_mode = 'sample' where id = ${seed.orgs.sg}`);
    expect(await pass(chain, T0)).toMatchObject({ wallets: 0 });
    await rows(sql`update organizations set data_mode = 'live' where id = ${seed.orgs.sg}`);
    // the pass stays 10 seconds behind the newest block (B109). This chain makes a block a second: 10 blocks, so
    // "too-new" (5 blocks deep) waits and "almost" (12 deep) does not
    chain.grow(60).pay(chain.head - 30, "scheduled", 11n).pay(chain.head - 12, "almost", 13n).pay(chain.head - 5, "too-new", 12n);
    expect(await pass(chain, T0)).toMatchObject({ wallets: 1, added: 2, handedOver: 0, failed: 0, stoppedForTime: false }); // Base is off here: nothing goes to matching
    expect(await tried()).toMatchObject({ failures: 0, error: null });
    expect(await pass(chain, T0 + 10_000)).toMatchObject({ wallets: 0 }); // not due again yet
    expect(await pass(chain, T0 + 55_000)).toMatchObject({ wallets: 1, added: 0 });
  });

  it("a failing source is noted as one word, waits longer each time, and recovers", async () => {
    let at = T0 + 3_600_000;
    chain.before = () => ({ status: 429 });
    for (const [n, wait] of [[1, 60_000], [2, 120_000], [3, 240_000]]) {
      expect(await pass(chain, at)).toMatchObject({ wallets: 1, failed: 1 });
      const t = await tried();
      expect(t).toMatchObject({ failures: n, error: "rate_limited" });
      expect(new Date(String(t.next_try_at)).getTime()).toBe(at + wait);
      at += wait;
    }
    expect(syncRetryMs(50)).toBe(3_600_000);
    chain.before = undefined;
    expect(await pass(chain, at)).toMatchObject({ wallets: 1, failed: 0 });
    expect(await tried()).toMatchObject({ failures: 0, error: null });
  });

  it("reads an Arbitrum One wallet from the Arbitrum One source only, and leaves it waiting while that network is off", async () => {
    // B117: one adapter, one stream per wallet on its own network. Fictional chain, never the network.
    const at = T0 + 30 * 3_600_000;
    const arb = new FakeChain(80, "arbitrum_one");
    const arbWallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'arbitrum_one', ${WALLET}, 'Receipts, Arbitrum One (fictional)') returning id`))[0].id);
    const arbTried = async () => (await rows(sql`select failures from chain_stream_tries where wallet_id = ${arbWallet}`))[0];
    // only Base is on: the Arbitrum One wallet is not touched at all
    expect(await runDueChainSyncs(jobsDb(), { sources: { base: chain.source() }, clock: () => at, deadline: at + 1 })).toMatchObject({ failed: 0 });
    expect(await arbTried()).toBeUndefined();
    // with its own source it is read, at chain 42161. The stream starts at block 10 (this fictional chain is older than
    // the workspace's invoices); the payment is 60 blocks deep, past the 10 seconds kept behind the newest block (40
    // blocks at 250 ms)
    await syncStream(arb.source(), await pgIngestStore(ops, arbWallet, 42161), { address: WALLET, startBlock: 10n, finalDepth: 20, headLag: 2n, maxSpan: 16n });
    arb.grow(120).pay(arb.head - 60, "arb-paid", 5_000_000n);
    const arbPass = (when: number) => runDueChainSyncs(jobsDb(), { sources: { arbitrum_one: arb.source() }, clock: () => when, deadline: when + 1 });
    expect(await arbPass(at + 3_600_000)).toMatchObject({ wallets: 1, added: 1, failed: 0 });
    expect(await arbTried()).toMatchObject({ failures: 0 });
    const [e] = await rows(sql`select chain_id::int as c, amount_base_units::text as a from chain_events where wallet_id = ${arbWallet}`);
    expect(e).toEqual({ c: 42161, a: "5000000" });
    // a store never takes a source of another chain
    await refused(pgIngestStore(ops, arbWallet, BASE), /not read from chain 8453/);
    // the setup path still refuses an Arbitrum One wallet until the founder turns it on
    const def = String((await rows(sql`select pg_get_functiondef('prov_add_entity_wallet(text,text,text,text)'::regprocedure) as d`))[0].d);
    expect(def).toContain("network is ethereum, tron or solana");
    await rows(sql`update entity_wallets set status = 'removed', removed_at = now() where id = ${arbWallet}`);
  });

  it("reads an Ethereum wallet only with its own stream switch, from the Ethereum source only", async () => {
    // B118: Ethereum's per-check reads are on whenever its key is set; the continuous reader needs its own switch
    expect(streamSwitchOn("ethereum", {})).toBe(false);
    expect(streamSwitchOn("ethereum", { CLEARLINE_CHAIN_STREAM_ETHEREUM: "1" })).toBe(true);
    expect(streamSwitchOn("base", { CLEARLINE_CHAIN_STREAM_ETHEREUM: "1" })).toBe(false);
    // live reads stay refused in tests even with every Ethereum setting present: the pass has nothing to read
    expect(await runDueChainSyncs(jobsDb(), { env: { CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_STREAM_ETHEREUM: "1", ETHEREUM_RPC_URL: "https://rpc.example.test/eth", VITEST: "1" } }).catch((e: Error) => e.message)).toMatch(/test|CI|live/i);
    const at = T0 + 40 * 3_600_000;
    const eth = new FakeChain(80, "ethereum");
    const ethWallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'ethereum', ${WALLET}, 'Receipts, Ethereum (fictional)') returning id`))[0].id);
    const ethTried = async () => (await rows(sql`select failures from chain_stream_tries where wallet_id = ${ethWallet}`))[0];
    // only Base is on: the Ethereum wallet is not touched at all
    expect(await runDueChainSyncs(jobsDb(), { sources: { base: chain.source() }, clock: () => at, deadline: at + 1 })).toMatchObject({ failed: 0 });
    expect(await ethTried()).toBeUndefined();
    // with its own source it is read at chain 1; the payment is 30 blocks deep, past the 2 blocks kept behind the head
    await syncStream(eth.source(), await pgIngestStore(ops, ethWallet, 1), { address: WALLET, startBlock: 10n, finalDepth: 20, headLag: 2n, maxSpan: 16n });
    eth.grow(60).pay(eth.head - 30, "eth-paid", 7_000_000n);
    expect(await runDueChainSyncs(jobsDb(), { sources: { ethereum: eth.source() }, clock: () => at + 3_600_000, deadline: at + 3_600_001 })).toMatchObject({ wallets: 1, added: 1, failed: 0 });
    expect(await ethTried()).toMatchObject({ failures: 0 });
    const [e] = await rows(sql`select chain_id::int as c, amount_base_units::text as a, lower(token_contract) as k from chain_events where wallet_id = ${ethWallet}`);
    expect(e).toEqual({ c: 1, a: "7000000", k: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" });
    await refused(pgIngestStore(ops, ethWallet, BASE), /not read from chain 8453/);
    await rows(sql`update entity_wallets set status = 'removed', removed_at = now() where id = ${ethWallet}`);
  });

  it("reads a Polygon wallet from the Polygon source only, and the database takes only a real 0x address for it", async () => {
    // B119: same adapter, its own network switch (CLEARLINE_CHAIN_POLYGON) and source. Fictional chain, never the network.
    const at = T0 + 50 * 3_600_000;
    const pol = new FakeChain(80, "polygon");
    await refused(rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'polygon', ${"0x" + "0".repeat(40)}, 'zero (fictional)')`), /entity_wallets_address_chk/);
    await refused(rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'polygon', 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8', 'tron-shaped (fictional)')`), /entity_wallets_address_chk/);
    const polWallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'polygon', ${WALLET}, 'Receipts, Polygon (fictional)') returning id`))[0].id);
    const polTried = async () => (await rows(sql`select failures from chain_stream_tries where wallet_id = ${polWallet}`))[0];
    // only Base is on: the Polygon wallet is not touched at all
    expect(await runDueChainSyncs(jobsDb(), { sources: { base: chain.source() }, clock: () => at, deadline: at + 1 })).toMatchObject({ failed: 0 });
    expect(await polTried()).toBeUndefined();
    // with its own source it is read at chain 137; the payment is 30 blocks deep, past the 10 blocks kept behind the head
    await syncStream(pol.source(), await pgIngestStore(ops, polWallet, 137), { address: WALLET, startBlock: 10n, finalDepth: 20, headLag: 2n, maxSpan: 16n });
    pol.grow(60).pay(pol.head - 30, "pol-paid", 9_000_000n);
    expect(await runDueChainSyncs(jobsDb(), { sources: { polygon: pol.source() }, clock: () => at + 3_600_000, deadline: at + 3_600_001 })).toMatchObject({ wallets: 1, added: 1, failed: 0 });
    expect(await polTried()).toMatchObject({ failures: 0 });
    const [e] = await rows(sql`select chain_id::int as c, amount_base_units::text as a, lower(token_contract) as k from chain_events where wallet_id = ${polWallet}`);
    expect(e).toEqual({ c: 137, a: "9000000", k: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359" });
    await refused(pgIngestStore(ops, polWallet, BASE), /not read from chain 8453/);
    // the setup path still refuses a Polygon wallet until the founder turns it on
    const def = String((await rows(sql`select pg_get_functiondef('prov_add_entity_wallet(text,text,text,text)'::regprocedure) as d`))[0].d);
    expect(def).toContain("network is ethereum, tron or solana");
    await rows(sql`update entity_wallets set status = 'removed', removed_at = now() where id = ${polWallet}`);
  });

  it("starts no wallet when the time is up, and none for a removed wallet", async () => {
    const at = T0 + 90 * 3_600_000;
    expect(await pass(chain, at, { deadline: at })).toMatchObject({ wallets: 0, stoppedForTime: true });
    await rows(sql`update entity_wallets set status = 'removed', removed_at = now() where id = ${wallet}`);
    expect(await pass(chain, at)).toMatchObject({ wallets: 0, stoppedForTime: false });
  });
});
