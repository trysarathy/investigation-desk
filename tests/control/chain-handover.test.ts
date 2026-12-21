/**
 * v4 M1 part 4: final transfers of the continuous Base reader become facts the matching engine uses, on PostgreSQL 16
 * and through the real viem adapter from a fictional chain (never the network). Base is switched on here for the test
 * only, as the founder would for real workspaces. Fictional data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { FakeChain, PAYER, RPC_URL, USDC, WALLET, txHash } from "../clearline/chain-ingest/fake-chain";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { reconcile } from "../../src/lib/clearline/merchant/reconcile";
import { syncStream } from "../../src/lib/clearline/chain-ingest/sync";
import { chainLogs } from "../../src/server/chain-logs";
import { pgIngestStore } from "../../src/server/chain-ingest";
import { closeDatabase } from "../../src/server/db/client";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { loadReconcileInput } from "../../src/server/merchant-store";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";

const BASE = 8453, DEPTH = 20;
const HUGE = 123_456_789_012_345_678_901_234_567n;
const chain = new FakeChain(60).pay(20, "keep", 250_000_001n).pay(24, "huge", HUGE).pay(50, "young", 7n);
let ops: TenantContext, wallet = "", entity = "", stored: { enabled: boolean; depth: number };
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const base = (enabled: boolean, depth: number) => rows(sql`update network_config set enabled = ${enabled}, confirmations_required = ${depth} where network = 'base'`);
const store = () => pgIngestStore(ops, wallet, BASE);
const read = async (startBlock = 10n) => { const s = await store(); return syncStream(chain.source(), s, { address: WALLET, startBlock, finalDepth: DEPTH, headLag: 2n, maxSpan: 16n }); };
const handOver = async () => (await store()).handOver(chain.source().evidence);
const facts = () => rows(sql`select tx_hash, finalised, block::int as b, amount_base_units::text as a from chain_transfers where network = 'base' order by block, tx_hash`);
const engine = async () => {
  const input = await withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) => loadReconcileInput(tx, ops.orgId, entity), { read: true });
  return { input, ex: reconcile(input).exceptions.filter((e) => e.transfer?.network === "base") };
};

beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const email = MERCHANT_SEED_USERS.find((u) => u.email === "ops@straits-demo.example")!.email;
  ops = await resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  entity = String((await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.sg} order by id limit 1`))[0].id);
  wallet = String((await rows(sql`insert into entity_wallets (org_id, entity_id, network, address, label) values (${seed.orgs.sg}, ${entity}, 'base', ${WALLET}, 'Receipts, Base (fictional)') returning id`))[0].id);
  await rows(sql`update organizations set data_mode = 'live' where id = ${seed.orgs.sg}`);
  const [n] = await rows(sql`select enabled, confirmations_required as depth from network_config where network = 'base'`);
  stored = n as typeof stored;
});
afterAll(async () => {
  // shared configuration, not the seed's: put it back for the next file
  await base(stored.enabled, stored.depth);
  await rows(sql`update token_config set sample_only = true where network = 'base'`);
  await closeDatabase(); await closeOwner();
});

it("where Base is off, nothing reaches matching; the transfers wait", async () => {
  chain.finalizedAt = 40;
  expect(await read()).toMatchObject({ added: 3, finalised: 0 });
  expect(await read()).toMatchObject({ added: 0, finalised: 2 });
  expect(await handOver()).toBe(0);
  // the network alone is not enough: the token must be one this workspace works with
  await base(true, DEPTH);
  expect(await handOver()).toBe(0);
  expect(await facts()).toEqual([]);
});

it("once Base is on, every final transfer becomes a fact, once, with exact amounts and its source", async () => {
  await rows(sql`update token_config set sample_only = false where network = 'base'`);
  expect(await handOver()).toBe(2); // "young" is not final
  expect(await handOver()).toBe(0);
  expect(await facts()).toEqual([{ tx_hash: txHash("keep"), finalised: true, b: 20, a: "250000001" }, { tx_hash: txHash("huge"), finalised: true, b: 24, a: HUGE.toString() }]);
  const [f] = await rows(sql`select from_address_enc, to_address_enc, block_hash, evidence_host, evidence_endpoint, finality_rule, source_count, entity_id from chain_transfers where tx_hash = ${txHash("keep")}`);
  expect(f).toMatchObject({ block_hash: chain.hash(20), evidence_host: new URL(RPC_URL).host, evidence_endpoint: "eth_getLogs", finality_rule: "finalized_checkpoint", source_count: 1, entity_id: entity });
  expect(String(f.from_address_enc)).toMatch(/^ce1\./);
  expect(String(f.to_address_enc)).toMatch(/^ce1\./);
  expect(JSON.stringify(f)).not.toContain("secret-key");
});

it("the chain's own log can be shown for a fact, exactly as read, to those who may see its entity", async () => {
  const ask = [{ network: "base", txHash: txHash("huge"), logIndex: 0 }, { network: "base", txHash: txHash("nobody"), logIndex: 0 }, { network: "ethereum", txHash: txHash("keep"), logIndex: 0 }];
  const logs = await chainLogs(ops, entity, ask);
  expect(logs).toHaveLength(1); // not another chain's, and nothing made up for one never read
  const raw = logs[0].raw as { data: string; blockHash: string; blockNumber: string; transactionHash: string };
  expect(raw).toMatchObject({ transactionHash: txHash("huge"), blockNumber: "24", blockHash: chain.hash(24) });
  expect(BigInt(raw.data)).toBe(HUGE);
  expect(await chainLogs({ ...ops, entityScope: ["ENT-NONE"] }, entity, ask)).toEqual([]);
  expect(await chainLogs(ops, "ENT-OTHER", ask)).toEqual([]);
  await expect(chainLogs({ ...ops, role: "auditor" }, entity, ask)).rejects.toMatchObject({ status: 403 });
});

it("a deeper setting in the workspace holds a final transfer back", async () => {
  chain.grow(30); chain.finalizedAt = 60;
  expect(await read()).toMatchObject({ finalised: 1 });
  await base(true, 500);
  expect(await handOver()).toBe(0);
  await base(true, DEPTH);
  expect(await handOver()).toBe(1);
});

it("the engine sees them, and leaves a transfer to a listed wallet for a person", async () => {
  const { input, ex } = await engine();
  const huge = input.transfers.find((x) => x.txHash === txHash("huge"))!;
  expect(huge).toMatchObject({ network: "base", amountBaseUnits: HUGE, to: WALLET, tokenContract: USDC });
  expect(huge.from.toLowerCase()).toBe(PAYER);
  expect(ex.map((e) => e.ruleId)).toEqual(Array(3).fill("M2.reference.unattributed"));
});

it("a chain change takes the facts back in the same change, opens an exception each, and says so in the audit log", async () => {
  // the change goes below what was final: "young" comes back in another block, "huge" is gone for good
  chain.reorg(22, "b").pay(52, "young", 7n).grow(4); chain.finalizedAt = 20;
  expect(await read()).toMatchObject({ rolledBack: 2 });
  expect(await facts()).toMatchObject([{ tx_hash: txHash("keep"), finalised: true }, { tx_hash: txHash("huge"), finalised: false }, { tx_hash: txHash("young"), finalised: false }]);
  const opened = await rows(sql`select reason, status from recon_exceptions where id like 'CHAIN-REORG-%'`);
  expect(opened).toHaveLength(2);
  expect(String(opened[0].reason)).toContain("the chain replaced its block");
  expect(String(opened[0].reason)).not.toContain(WALLET);
  const [a] = await rows(sql`select details from audit_events where org_id = ${ops.orgId} and action = 'merchant_chain_final_reverted'`);
  expect(a.details).toMatchObject({ mode: "continuous", reverted: 2 });
  expect(await chainLogs(ops, entity, [{ network: "base", txHash: txHash("huge"), logIndex: 0 }])).toEqual([]); // the chain no longer has it
  expect((await rows(sql`select first_break from audit_chain_verify(${ops.orgId}::uuid)`))[0].first_break).toBeNull();
  const { input } = await engine();
  const need = input.networks.find((n) => n.network === "base")!.confirmationsRequired;
  for (const name of ["huge", "young"]) expect(input.transfers.find((x) => x.txHash === txHash(name))!.confirmations).toBeLessThan(need);
});

it("a transfer that came back in another block stays not final until a person decides", async () => {
  chain.grow(40); chain.finalizedAt = 100;
  expect((await read()).finalised).toBeGreaterThan(0);
  expect(await handOver()).toBe(0);
  expect((await facts()).filter((f) => f.finalised).map((f) => f.tx_hash)).toEqual([txHash("keep")]);
});

it("a fact taken back becomes final again in the very same block", async () => {
  await rows(sql`update chain_transfers set finalised = false, confirmations = 0 where tx_hash = ${txHash("keep")}`);
  expect(await handOver()).toBe(1);
  expect((await facts())[0]).toMatchObject({ tx_hash: txHash("keep"), finalised: true, b: 20 });
});
