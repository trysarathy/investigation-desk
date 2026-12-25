/**
 * v4 M7 part 8 (B173, drizzle/0141): the continuous reader's Postgres store keeps Solana (SPL USDC) transfers the way the
 * per-check reader writes them (base58 signature as the transaction id, the slot's base58 blockhash, the exact mint), and
 * final ones become facts the matching engine uses, final at Solana's finalized commitment. A fictional in-memory
 * Solana source; since B174 (drizzle/0142) the scheduled pass reads Solana wallets behind both switches. Fictional data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { type IngestSource, type IngestedTransfer, RangeTooLargeError } from "../../src/lib/clearline/chain-ingest/model";
import { syncStream } from "../../src/lib/clearline/chain-ingest/sync";
import { SOLANA_CHAIN_ID } from "../../src/lib/clearline/chain-ingest/solana-source";
import { isSolanaAddress, isSolanaSignature } from "../../src/lib/clearline/merchant/chain/solana";
import { SOLANA_STREAM_LIMITS, factBlockHash, pgIngestStore, runDueChainSyncs, streamChainIdOf, streamSwitchOn } from "../../src/server/chain-ingest";
import { closeDatabase } from "../../src/server/db/client";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A fictional base58 text of `len` characters, fixed by `seed` (not a real key, signature or block). */
const b58 = (seed: string, len: number) => {
  let out = "", i = 0;
  while (out.length < len) for (const byte of createHash("sha256").update(`${seed}:${i++}`).digest()) if (out.length < len) out += B58[byte % 58];
  return out.replace(/^1/, "2"); // no leading "1" (a zero byte), so the length is what base58 of the bytes would give
};
const WALLET = b58("fictional-solana-wallet", 44);
const PAYER = b58("fictional-solana-payer", 44);
const sig = (name: string) => b58(`sig:${name}`, 88);

class FakeSolana implements IngestSource {
  readonly chainId = SOLANA_CHAIN_ID;
  readonly evidence = { source: "solana-rpc", host: "solana.fictional.example" };
  height = 60; finalizedAt = 0; salt = "a";
  pays: { name: string; slot: number; amount: bigint; mint: string }[] = [];
  hash(n: number) { return b58(`block:${this.salt}:${n}`, 44); }
  async check() {}
  async head() { return BigInt(this.height); }
  async finalized() { return BigInt(this.finalizedAt); }
  async block(n: bigint) { return n > BigInt(this.height) ? null : { number: n, hash: this.hash(Number(n)), timestampMs: Date.UTC(2026, 11, 1) + Number(n) * 400 }; }
  async transfers(address: string, from: bigint, to: bigint): Promise<IngestedTransfer[]> {
    return this.pays.filter((p) => address === WALLET && BigInt(p.slot) >= from && BigInt(p.slot) <= to).map((p) => ({
      chainId: SOLANA_CHAIN_ID, txHash: sig(p.name), logIndex: 1001, blockNumber: BigInt(p.slot), blockHash: this.hash(p.slot),
      timestamp: new Date(Date.UTC(2026, 11, 1) + p.slot * 400).toISOString(), tokenContract: p.mint, symbol: "USDC", decimals: 6,
      from: PAYER, to: WALLET, amountBaseUnits: p.amount,
      raw: { address: p.mint, topics: ["transferChecked", PAYER, WALLET], data: p.amount.toString(), blockNumber: String(p.slot), blockHash: this.hash(p.slot), transactionHash: sig(p.name), logIndex: 1001 },
    }));
  }
}

let ops: TenantContext, wallet = "", usdc = "", chain: FakeSolana, stored: { enabled: boolean; depth: number; sample: boolean };
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const store = () => pgIngestStore(ops, wallet, SOLANA_CHAIN_ID);
const read = async () => syncStream(chain, await store(), { address: WALLET, startBlock: 10n, finalDepth: 32, headLag: 2n, maxSpan: 16n });
const handOver = async () => (await store()).handOver(chain.evidence);
const facts = () => rows(sql`select tx_hash, log_index, block_hash, finalised, finality_rule, evidence_endpoint, amount_base_units::text as a, token_contract from chain_transfers where network = 'solana' and source = 'chain_client' order by block, tx_hash`);

beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const email = MERCHANT_SEED_USERS.find((u) => u.email === "ops@straits-demo.example")!.email;
  ops = await resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  const entity = String((await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.sg} order by id limit 1`))[0].id);
  wallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'solana', ${WALLET}, 'Receipts, Solana (fictional)') returning id`))[0].id);
  const [n] = await rows(sql`select n.enabled, n.confirmations_required as depth, k.sample_only as sample, k.contract from network_config n join token_config k on k.network = n.network where n.network = 'solana' order by k.contract limit 1`);
  stored = n as typeof stored; usdc = String(n.contract);
  chain = new FakeSolana();
  await rows(sql`update network_config set enabled = false where network = 'solana'`);
  // the same mint in another case is a different Solana address (base58 is case-sensitive)
  const i = [...usdc].findIndex((c) => c.toLowerCase() !== c.toUpperCase() && B58.includes(c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  const flip = (c: string) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase());
  const lookAlike = usdc.slice(0, i) + flip(usdc[i]) + usdc.slice(i + 1);
  chain.pays.push({ name: "keep", slot: 20, amount: 250_000_001n, mint: usdc }, { name: "case", slot: 22, amount: 5n, mint: lookAlike }, { name: "young", slot: 55, amount: 7n, mint: usdc });
});
afterAll(async () => {
  await rows(sql`update network_config set enabled = ${stored.enabled}, confirmations_required = ${stored.depth} where network = 'solana'`);
  await rows(sql`update token_config set sample_only = ${stored.sample} where network = 'solana'`);
  await closeDatabase(); await closeJobs(); await closeOwner();
});

it("a Solana wallet's stream is read from Clearline's Solana stream id only, and its hashes stay as Solana writes them (B173)", async () => {
  expect(isSolanaAddress(WALLET) && isSolanaSignature(sig("keep"))).toBe(true);
  expect(streamChainIdOf("solana")).toBe(SOLANA_CHAIN_ID);
  expect(streamChainIdOf("tron")).not.toBe(SOLANA_CHAIN_ID);
  await expect(pgIngestStore(ops, wallet, 8453)).rejects.toThrow(/solana wallet is not read from chain 8453/);
  expect(factBlockHash("solana", chain.hash(5))).toBe(chain.hash(5));
});

it("keeps Solana transfers with the base58 signature and the slot's blockhash", async () => {
  chain.finalizedAt = 45;
  expect(await read()).toMatchObject({ added: 3 });
  const kept = await rows(sql`select tx_hash, block_hash, log_index from chain_events where chain_id = ${SOLANA_CHAIN_ID} order by block_number`);
  expect(kept.map((r) => r.tx_hash)).toEqual([sig("keep"), sig("case"), sig("young")]);
  expect(kept[0]).toMatchObject({ block_hash: chain.hash(20), log_index: 1001 });
});

it("only the Solana stream id may hold base58 ids, and a Solana stream never holds 0x ids", async () => {
  const [st] = await rows(sql`select entity_id from chain_streams where wallet_id = ${wallet}::uuid`);
  const seen: (string | undefined)[] = [];
  // each case in its own transaction, rolled back: a stream for the event to belong to, then the event
  for (const [c, h, b] of [[8453, sig("evm"), chain.hash(1)], [728126428, sig("tron"), chain.hash(1)], [SOLANA_CHAIN_ID, `0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`], [SOLANA_CHAIN_ID, sig("hex-block"), `0x${"b".repeat(64)}`], [SOLANA_CHAIN_ID, sig("ok"), chain.hash(1)]] as const) {
    let constraint: string | undefined;
    await ownerDb().transaction(async (tx) => {
      constraint = await tx.execute(sql`insert into chain_streams (org_id, entity_id, wallet_id, chain_id, start_block, version, cursor_block, final_block, head_block, checkpoints, saved_at)
        values (${ops.orgId}::uuid, ${st.entity_id}, ${wallet}::uuid, ${c}, 1, 1, 1, 0, 1, '[]'::jsonb, now()) on conflict do nothing`).then(() => tx.execute(sql`insert into chain_events (org_id, entity_id, wallet_id, chain_id, tx_hash, log_index, block_hash, block_number, block_at, token_contract, symbol, decimals, amount_base_units, from_address, raw, read_at)
        values (${ops.orgId}::uuid, ${st.entity_id}, ${wallet}::uuid, ${c}, ${h}, 0, ${b}, 1, now(), 'x', 'USDC', 6, 1, 'x', '{}'::jsonb, now())`)).then(() => "kept", (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
      tx.rollback();
    }).catch(() => undefined);
    seen.push(constraint);
  }
  expect(seen).toEqual(["chain_events_hash_chk", "chain_events_hash_chk", "chain_events_hash_chk", "chain_events_hash_chk", "kept"]);
  // nothing kept from any of them
  expect(await rows(sql`select 1 from chain_streams where wallet_id = ${wallet}::uuid and chain_id <> ${SOLANA_CHAIN_ID}`)).toEqual([]);
  expect(await rows(sql`select 1 from chain_events where tx_hash = ${sig("ok")}`)).toEqual([]);
});

it("where Solana is off nothing reaches matching; once on, a final transfer of the exact mint becomes a fact, from getTransaction", async () => {
  expect(await read()).toMatchObject({ finalised: 2 }); // second read: keep and case are below the finalized slot 45
  expect(await handOver()).toBe(0);
  await rows(sql`update network_config set enabled = true, confirmations_required = 32 where network = 'solana'`);
  await rows(sql`update token_config set sample_only = false where network = 'solana'`);
  expect(await handOver()).toBe(1); // "case" is another mint (one letter's case); "young" is not final
  expect(await handOver()).toBe(0);
  expect(await facts()).toEqual([{ tx_hash: sig("keep"), log_index: 1001, block_hash: chain.hash(20), finalised: true, finality_rule: "finalized_checkpoint", evidence_endpoint: "getTransaction", a: "250000001", token_contract: usdc }]);
});

it("a chain change takes the Solana fact back in the same change", async () => {
  chain.salt = "b"; chain.finalizedAt = 15; // every slot from 10 replaced; "keep" now in another block
  expect((await read()).rolledBack).toBeGreaterThan(0);
  expect(await facts()).toMatchObject([{ tx_hash: sig("keep"), finalised: false }]);
  const [a] = await rows(sql`select details from audit_events where org_id = ${ops.orgId} and action = 'merchant_chain_final_reverted'`);
  expect(a.details).toMatchObject({ mode: "continuous", reverted: 1 });
});

it("the scheduled pass follows Solana only with both switches and an RPC address, and refuses live reads in tests (B174)", async () => {
  expect(streamSwitchOn("solana", {})).toBe(false);
  expect(streamSwitchOn("solana", { CLEARLINE_CHAIN_SOLANA: "1" })).toBe(false); // per-check reads alone never start it
  expect(streamSwitchOn("solana", { CLEARLINE_CHAIN_STREAM_SOLANA: "1" })).toBe(false);
  expect(streamSwitchOn("solana", { CLEARLINE_CHAIN_SOLANA: "1", CLEARLINE_CHAIN_STREAM_SOLANA: "1" })).toBe(true);
  expect(streamSwitchOn("tron", { CLEARLINE_CHAIN_SOLANA: "1", CLEARLINE_CHAIN_STREAM_SOLANA: "1" })).toBe(false);
  expect(SOLANA_STREAM_LIMITS).toEqual({ maxSignaturePages: 3, maxTransactions: 100 });
  const on = { CLEARLINE_CHAIN_SOLANA: "1", CLEARLINE_CHAIN_STREAM_SOLANA: "1", SOLANA_RPC_URL: "https://solana.fictional.example" };
  for (const env of [{ ...on, CLEARLINE_CHAIN_LIVE: "0" }, { ...on, CLEARLINE_CHAIN_LIVE: "1", SOLANA_RPC_URL: "" }, { ...on, CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_STREAM_SOLANA: "0" }]) {
    expect(await runDueChainSyncs(jobsDb(), { env })).toBeNull();
  }
  await expect(runDueChainSyncs(jobsDb(), { env: { ...on, CLEARLINE_CHAIN_LIVE: "1", VITEST: "true" } })).rejects.toThrow("refused in tests");
});

it("a Solana wallet is picked only when Solana is on, so it never takes a place ahead of a wallet that can be read (B174)", async () => {
  await rows(sql`update organizations set data_mode = 'live' where id = ${ops.orgId}::uuid`); // the pass reads live workspaces only
  const at = new Date(Date.UTC(2027, 0, 5));
  const due = async (nets: string) => (await jobsDb().execute(sql`select wallet_id::text as w from chain_streams_due(${at}, 50, ${sql.raw(`array[${nets}]::text[]`)})`)).rows.map((r) => (r as { w: string }).w);
  expect(await due("'base', 'tron'")).not.toContain(wallet);
  expect(await due("'solana'")).toContain(wallet);
  // the older two-argument form is gone (B199, 0145): no release calls it, so nothing can pick a wallet without the switches
  await expect(jobsDb().execute(sql`select wallet_id::text as w from chain_streams_due(${at}, 50)`)).rejects.toMatchObject({ cause: { code: "42883" } }); // undefined_function
  expect((await jobsDb().execute(sql`select pg_get_function_identity_arguments(oid) as a from pg_proc where proname = 'chain_streams_due'`)).rows)
    .toEqual([{ a: "p_at timestamp with time zone, p_limit integer, p_networks text[]" }]);
  expect(await runDueChainSyncs(jobsDb(), { sources: { base: chain }, clock: () => at.getTime(), deadline: at.getTime() + 1 })).toMatchObject({ wallets: 0, failed: 0 });
  expect(await rows(sql`select 1 from chain_stream_tries where wallet_id = ${wallet}::uuid`)).toEqual([]);
});

it("with Solana's own source the pass reads the wallet at Solana's stream id, and the fact becomes final at the finalized slot (B174)", async () => {
  chain.salt = "b"; chain.height = 1_200; chain.finalizedAt = 1_000;
  chain.pays.push({ name: "pass", slot: 900, amount: 42_000_000n, mint: usdc });
  const at = Date.UTC(2027, 0, 5);
  // 400 ms slots in this fake (the slowest documented): 25 slots behind the head, 16 to wait, and the finalized slot
  expect(await runDueChainSyncs(jobsDb(), { sources: { solana: chain }, clock: () => at, deadline: at + 1 })).toMatchObject({ wallets: 1, failed: 0 });
  const [e] = await rows(sql`select chain_id::int as c, tx_hash, amount_base_units::text as a from chain_events where wallet_id = ${wallet}::uuid and tx_hash = ${sig("pass")}`);
  expect(e).toEqual({ c: SOLANA_CHAIN_ID, tx_hash: sig("pass"), a: "42000000" });
  expect(await runDueChainSyncs(jobsDb(), { sources: { solana: chain }, clock: () => at + 3_600_000, deadline: at + 3_600_001 })).toMatchObject({ wallets: 1, failed: 0 });
  expect((await rows(sql`select failures, error from chain_stream_tries where wallet_id = ${wallet}::uuid`))[0]).toEqual({ failures: 0, error: null });
  expect(await facts()).toContainEqual(expect.objectContaining({ tx_hash: sig("pass"), finalised: true, finality_rule: "finalized_checkpoint", a: "42000000" }));
});

it("a slot that holds more than the pass may read fails the try with its own word, and nothing from it is kept (B174)", async () => {
  const at = Date.UTC(2027, 0, 6);
  const busy = Object.assign(Object.create(chain) as FakeSolana, {
    transfers: async () => { throw new RangeTooLargeError("more than 100 transactions"); },
  });
  chain.height = 1_400;
  expect(await runDueChainSyncs(jobsDb(), { sources: { solana: busy }, clock: () => at, deadline: at + 1 })).toMatchObject({ wallets: 1, failed: 1 });
  expect((await rows(sql`select failures, error from chain_stream_tries where wallet_id = ${wallet}::uuid`))[0]).toEqual({ failures: 1, error: "too_many_reads" });
});
