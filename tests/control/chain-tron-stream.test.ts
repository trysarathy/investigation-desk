/**
 * v4 M7 part 6 (B171, drizzle/0139): the continuous reader's Postgres store keeps TRON transfers the way the per-check
 * reader writes them (transaction id without 0x, block hash as TRON's blockID without 0x, exact base58 contracts), and
 * final ones become facts the matching engine uses, final when solidified. A fictional in-memory TRON source; the
 * scheduled pass still does not read TRON (chain_streams_due is unchanged). Fictional data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import type { IngestSource, IngestedTransfer } from "../../src/lib/clearline/chain-ingest/model";
import { syncStream } from "../../src/lib/clearline/chain-ingest/sync";
import { TRON_CHAIN_ID } from "../../src/lib/clearline/chain-ingest/tron-source";
import { factBlockHash, pgIngestStore, streamChainIdOf } from "../../src/server/chain-ingest";
import { closeDatabase } from "../../src/server/db/client";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

const WALLET = "TFictiona1Wa11etReceiptsXyzAbcdEFG"; // fictional, base58 alphabet, 34 characters
const PAYER = "TFictiona1PayerAbcdefghijkmnopqrsT";
const hex = (n: number, salt = "") => (salt + n.toString(16)).padStart(64, "0").slice(-64);
const txId = (name: string) => Buffer.from(name.padEnd(32, "-")).toString("hex").slice(0, 64);

class FakeTron implements IngestSource {
  readonly chainId = TRON_CHAIN_ID;
  readonly evidence = { source: "tron-rpc", host: "tron.fictional.example" };
  height = 60; finalizedAt = 0; salt = "a";
  pays: { name: string; block: number; amount: bigint; contract: string }[] = [];
  constructor(private readonly usdt: string) {}
  hash(n: number) { return `0x${hex(n, this.salt)}`; }
  async check() {}
  async head() { return BigInt(this.height); }
  async finalized() { return BigInt(this.finalizedAt); }
  async block(n: bigint) { return n > BigInt(this.height) ? null : { number: n, hash: this.hash(Number(n)), timestampMs: Date.UTC(2026, 11, 1) + Number(n) * 3_000 }; }
  async transfers(address: string, from: bigint, to: bigint): Promise<IngestedTransfer[]> {
    return this.pays.filter((p) => address === WALLET && BigInt(p.block) >= from && BigInt(p.block) <= to).map((p) => ({
      chainId: TRON_CHAIN_ID, txHash: txId(p.name), logIndex: 0, blockNumber: BigInt(p.block), blockHash: this.hash(p.block),
      timestamp: new Date(Date.UTC(2026, 11, 1) + p.block * 3_000).toISOString(), tokenContract: p.contract, symbol: "USDT", decimals: 6,
      from: PAYER, to: WALLET, amountBaseUnits: p.amount,
      raw: { address: p.contract, topics: [], data: `0x${p.amount.toString(16)}`, blockNumber: String(p.block), blockHash: this.hash(p.block), transactionHash: `0x${txId(p.name)}`, logIndex: 0 },
    }));
  }
}

let ops: TenantContext, wallet = "", usdt = "", chain: FakeTron, stored: { enabled: boolean; depth: number; sample: boolean };
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const store = () => pgIngestStore(ops, wallet, TRON_CHAIN_ID);
const read = async () => syncStream(chain, await store(), { address: WALLET, startBlock: 10n, finalDepth: 19, headLag: 2n, maxSpan: 16n });
const handOver = async () => (await store()).handOver(chain.evidence);
const facts = () => rows(sql`select tx_hash, block_hash, finalised, finality_rule, amount_base_units::text as a, token_contract from chain_transfers where network = 'tron' and source = 'chain_client' order by block, tx_hash`);

beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const email = MERCHANT_SEED_USERS.find((u) => u.email === "ops@straits-demo.example")!.email;
  ops = await resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  const entity = String((await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.sg} order by id limit 1`))[0].id);
  wallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'tron', ${WALLET}, 'Receipts, TRON (fictional)') returning id`))[0].id);
  const [n] = await rows(sql`select n.enabled, n.confirmations_required as depth, k.sample_only as sample, k.contract from network_config n join token_config k on k.network = n.network where n.network = 'tron' order by k.contract limit 1`);
  stored = n as typeof stored; usdt = String(n.contract);
  chain = new FakeTron(usdt);
  await rows(sql`update network_config set enabled = false where network = 'tron'`);
  // the same contract in another case is a different TRON address (base58 is case-sensitive)
  const lookAlike = usdt.slice(0, -1) + (usdt.at(-1) === usdt.at(-1)!.toLowerCase() ? usdt.at(-1)!.toUpperCase() : usdt.at(-1)!.toLowerCase());
  chain.pays.push({ name: "keep", block: 20, amount: 250_000_001n, contract: usdt }, { name: "case", block: 22, amount: 5n, contract: lookAlike }, { name: "young", block: 55, amount: 7n, contract: usdt });
});
afterAll(async () => {
  await rows(sql`update network_config set enabled = ${stored.enabled}, confirmations_required = ${stored.depth} where network = 'tron'`);
  await rows(sql`update token_config set sample_only = ${stored.sample} where network = 'tron'`);
  await closeDatabase(); await closeOwner();
});

it("a TRON wallet's stream is read from TRON's chain id only (B171)", async () => {
  expect(streamChainIdOf("tron")).toBe(TRON_CHAIN_ID);
  expect(streamChainIdOf("base")).toBe(8453);
  expect(streamChainIdOf("solana")).toBeUndefined();
  await expect(pgIngestStore(ops, wallet, 8453)).rejects.toThrow(/tron wallet is not read from chain 8453/);
  expect(factBlockHash("tron", `0x${hex(5)}`)).toBe(hex(5));
  expect(factBlockHash("base", `0x${hex(5)}`)).toBe(`0x${hex(5)}`);
});

it("keeps TRON transfers with TRON's own transaction id, without 0x", async () => {
  chain.finalizedAt = 45;
  expect(await read()).toMatchObject({ added: 3 });
  const kept = await rows(sql`select tx_hash, block_hash from chain_events where chain_id = ${TRON_CHAIN_ID} order by block_number`);
  expect(kept.map((r) => r.tx_hash)).toEqual([txId("keep"), txId("case"), txId("young")]);
  expect(kept[0].block_hash).toBe(chain.hash(20));
});

it("only TRON's chain id may hold an id without 0x", async () => {
  const [st] = await rows(sql`select entity_id from chain_streams where wallet_id = ${wallet}::uuid`);
  // inside one transaction that is rolled back: a Base stream for the event to belong to, then the refused event
  let seenConstraint: string | undefined;
  const tried = await ownerDb().transaction(async (tx) => {
    await tx.execute(sql`insert into chain_streams (org_id, entity_id, wallet_id, chain_id, start_block, version, cursor_block, final_block, head_block, checkpoints, saved_at)
      values (${ops.orgId}::uuid, ${st.entity_id}, ${wallet}::uuid, 8453, 1, 1, 1, 0, 1, '[]'::jsonb, now())`);
    const err: string | undefined = await tx.execute(sql`insert into chain_events (org_id, entity_id, wallet_id, chain_id, tx_hash, log_index, block_hash, block_number, block_at, token_contract, symbol, decimals, amount_base_units, from_address, raw, read_at)
      values (${ops.orgId}::uuid, ${st.entity_id}, ${wallet}::uuid, 8453, ${txId("evm")}, 0, ${chain.hash(1)}, 1, now(), '0xabc', 'USDC', 6, 1, '0xabc', '{}'::jsonb, now())`).then(() => "kept", (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
    seenConstraint = err;
    tx.rollback();
  }).catch((e: unknown) => e);
  expect(String(tried)).toMatch(/rollback/i); // nothing kept
  expect(await rows(sql`select 1 from chain_streams where wallet_id = ${wallet}::uuid and chain_id = 8453`)).toEqual([]);
  expect(seenConstraint).toBe("chain_events_hash_chk");
});

it("where TRON is off nothing reaches matching; once on, a final transfer of the exact contract becomes a fact, solidified", async () => {
  expect(await read()).toMatchObject({ finalised: 2 }); // second read: keep and case are below 45
  expect(await handOver()).toBe(0);
  await rows(sql`update network_config set enabled = true, confirmations_required = 19 where network = 'tron'`);
  await rows(sql`update token_config set sample_only = false where network = 'tron'`);
  expect(await handOver()).toBe(1); // "case" is another contract; "young" is not final
  expect(await handOver()).toBe(0);
  expect(await facts()).toEqual([{ tx_hash: txId("keep"), block_hash: hex(20, "a"), finalised: true, finality_rule: "solidified", a: "250000001", token_contract: usdt }]);
});

it("a chain change takes the TRON fact back in the same change", async () => {
  chain.salt = "b"; chain.finalizedAt = 15; // every block from 10 replaced; "keep" now in another block hash
  expect((await read()).rolledBack).toBeGreaterThan(0);
  expect(await facts()).toMatchObject([{ tx_hash: txId("keep"), finalised: false }]);
  const [a] = await rows(sql`select details from audit_events where org_id = ${ops.orgId} and action = 'merchant_chain_final_reverted'`);
  expect(a.details).toMatchObject({ mode: "continuous", reverted: 1 });
});
