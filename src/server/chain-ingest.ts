import "server-only";
import { and, eq, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { EvmIngestSource } from "@/lib/clearline/chain-ingest/evm-source";
import { type IngestCommit, IngestReadError, type IngestSource, type IngestStore, type RawTransferLog, type StoredTransfer, StreamMovedError, type StreamState } from "@/lib/clearline/chain-ingest/model";
import { blockBefore, syncStream } from "@/lib/clearline/chain-ingest/sync";
import { NETWORK_TIMING, type ReadSizes, measureBlockTimeMs, readSizes } from "@/lib/clearline/chain-ingest/timing";
import { NETWORK_READ_SPECS, finalityPolicyFor, networkFlagOn } from "@/lib/clearline/merchant/chain";
import { type Env, assertLiveChainAllowed } from "@/lib/clearline/merchant/chain/guard";
import { DEFAULT_RATE_LIMITS, DEFAULT_RETRY, RateLimiter, systemRuntime } from "@/lib/clearline/merchant/chain/resilience";
import { Secrets, TransportError, fetchTransport } from "@/lib/clearline/merchant/chain/transport";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import { merchantChainPolicy } from "@/lib/net/outbound-hosts";
import { can } from "./authz";
import { handOverFinal } from "./chain-handover";
import { takeBackFacts } from "./chain-verify";
import { serverAudit } from "./control";
import { openRows, sealRows } from "./crypto/fields";
import * as t from "./db/schema";
import { AccessDenied, requireEntity, resolveTenant, type TenantContext, withTenant } from "./tenant";

/**
 * v4 M1 part 2 (drizzle/0120): one stream of the continuous chain reader, kept in Postgres. Every change is one
 * transaction in the member's own context: the stream's position, the transfers, and the audit entries (which join the
 * hash-chained audit log) are saved together or not at all. The reading itself is src/lib/clearline/chain-ingest/.
 */
export interface PgIngestStore extends IngestStore {
  address: string;
  /** Read from here when the stream is new: a day before the entity's first invoice or the wallet's listing. */
  readFromMs(): Promise<number>;
  /** Give matching the final transfers it does not have yet (chain-handover.ts); how many. */
  handOver(from: { source: string; host: string }): Promise<number>;
  /** Note how a try went. */
  tried(at: Date, error: string | null, caughtUp: boolean): Promise<void>;
}

export async function pgIngestStore(ctx: TenantContext, walletId: string, chainId: number): Promise<PgIngestStore> {
  if (!can(ctx.role, "merchant_reconcile")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const tenant = { userId: ctx.userId, orgId: ctx.orgId };
  const [wallet] = await withTenant(tenant, (tx) => tx.select().from(t.entityWallets)
    .where(and(eq(t.entityWallets.orgId, ctx.orgId), eq(t.entityWallets.id, walletId), eq(t.entityWallets.status, "active"))), { read: true });
  if (!wallet) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, wallet.entityId);

  const S = t.chainStreams, E = t.chainEvents;
  const stream = and(eq(S.orgId, ctx.orgId), eq(S.walletId, walletId), eq(S.chainId, chainId));
  const live = and(eq(E.orgId, ctx.orgId), eq(E.walletId, walletId), eq(E.chainId, chainId), isNull(E.rolledBackAt));
  const parts = (k: string) => { const [, txHash, logIndex] = k.split("|"); return and(eq(E.txHash, txHash), eq(E.logIndex, Number(logIndex))); };
  const CHUNK = 500;
  const chunks = (keys: readonly string[]) => Array.from({ length: Math.ceil(keys.length / CHUNK) }, (_, i) => keys.slice(i * CHUNK, (i + 1) * CHUNK));

  return {
    address: wallet.address,

    async readFromMs() {
      const [first] = await withTenant(tenant, (tx) => tx.select({ at: sql<string | null>`min(${t.invoices.issuedAt})` }).from(t.invoices)
        .where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.entityId, wallet.entityId), ne(t.invoices.status, "void"))), { read: true });
      return Math.min(first?.at ? new Date(first.at).getTime() : Infinity, wallet.createdAt.getTime()) - LOOKBACK_MS;
    },

    handOver: (from) => withTenant(tenant, (tx) => handOverFinal(tx, ctx, wallet, chainId, from)),

    async tried(at, error, caughtUp) {
      const T = t.chainStreamTries;
      await withTenant(tenant, async (tx) => {
        const [was] = await tx.select({ n: T.failures }).from(T).where(and(eq(T.orgId, ctx.orgId), eq(T.walletId, walletId), eq(T.chainId, chainId)));
        const failures = error ? (was?.n ?? 0) + 1 : 0;
        const next = { triedAt: at, failures, error, nextTryAt: new Date(at.getTime() + (error ? syncRetryMs(failures) : caughtUp ? 50_000 : 0)) };
        await tx.insert(T).values({ orgId: ctx.orgId, entityId: wallet.entityId, walletId, chainId, ...next }).onConflictDoUpdate({ target: [T.orgId, T.walletId, T.chainId], set: next });
      });
    },

    async load(): Promise<StreamState | null> {
      const [s] = await withTenant(tenant, (tx) => tx.select().from(S).where(stream), { read: true });
      return s ? { version: s.version, startBlock: s.startBlock, cursor: s.cursorBlock, finalTo: s.finalBlock, head: s.headBlock, checkpoints: s.checkpoints.map((c) => ({ number: BigInt(c.number), hash: c.hash })) } : null;
    },

    async active(fromBlock, toBlock): Promise<StoredTransfer[]> {
      const rows = await withTenant(tenant, async (tx) => openRows(tx, ctx.orgId, "chain_events", await tx.select().from(E).where(and(live, gte(E.blockNumber, fromBlock), lte(E.blockNumber, toBlock)))), { read: true });
      return rows.map((r) => ({
        chainId: r.chainId, txHash: r.txHash, logIndex: r.logIndex, blockNumber: r.blockNumber, blockHash: r.blockHash, timestamp: r.blockAt.toISOString(),
        tokenContract: r.tokenContract, symbol: r.symbol, decimals: r.decimals, from: r.fromAddress, to: wallet.address, amountBaseUnits: BigInt(r.amountBaseUnits),
        raw: r.raw as RawTransferLog, final: r.final, rolledBack: false,
      }));
    },

    async commit(c: IngestCommit): Promise<void> {
      if (c.state.version !== c.expectVersion + 1) throw new StreamMovedError();
      const now = new Date();
      const at = {
        version: c.state.version, cursorBlock: c.state.cursor, finalBlock: c.state.finalTo, headBlock: c.state.head, savedAt: now,
        checkpoints: c.state.checkpoints.map((x) => ({ number: x.number.toString(), hash: x.hash })),
      };
      await withTenant(tenant, async (tx) => {
        // the position first: whoever moves the version owns this change, and a second worker writes nothing
        const moved = c.expectVersion === 0
          ? await tx.insert(S).values({ orgId: ctx.orgId, entityId: wallet.entityId, walletId, chainId, startBlock: c.state.startBlock, ...at }).onConflictDoNothing().returning({ v: S.version })
          : await tx.update(S).set(at).where(and(stream, eq(S.version, c.expectVersion))).returning({ v: S.version });
        if (moved.length !== 1) throw new StreamMovedError();
        // rolled back before added: the same transfer may come back in another block
        const gone: { txHash: string; logIndex: number; blockHash: string }[] = [];
        let done = 0;
        for (const keys of chunks(c.rollBack)) gone.push(...await tx.update(E).set({ rolledBackAt: now, final: false }).where(and(live, or(...keys.map(parts)))).returning({ txHash: E.txHash, logIndex: E.logIndex, blockHash: E.blockHash }));
        if (gone.length !== c.rollBack.length) throw new Error("chain ingest: a transfer to roll back is not there");
        // matching must never see a transfer the chain no longer has: its fact is taken back in this same change
        await takeBackFacts(tx, ctx, wallet.entityId, wallet.network as NetworkId, gone, now);
        const rows = await sealRows(tx, ctx.orgId, "chain_events", c.add.map((x) => ({
          orgId: ctx.orgId, entityId: wallet.entityId, walletId, chainId: x.chainId, txHash: x.txHash, logIndex: x.logIndex, blockHash: x.blockHash, blockNumber: x.blockNumber, blockAt: new Date(x.timestamp),
          tokenContract: x.tokenContract, symbol: x.symbol, decimals: x.decimals, amountBaseUnits: x.amountBaseUnits.toString(), fromAddress: x.from, raw: x.raw, readAt: now,
        })));
        for (let i = 0; i < rows.length; i += CHUNK) {
          // the very same block can come back after a change: its transfers count again
          await tx.insert(E).values(rows.slice(i, i + CHUNK)).onConflictDoUpdate({ target: [E.orgId, E.walletId, E.chainId, E.txHash, E.logIndex, E.blockHash], set: { rolledBackAt: null }, setWhere: sql`${E.rolledBackAt} is not null` });
        }
        for (const keys of chunks(c.finalise)) done += (await tx.update(E).set({ final: true }).where(and(live, or(...keys.map(parts)))).returning({ x: E.logIndex })).length;
        if (done !== c.finalise.length) throw new Error("chain ingest: a transfer to finish is not there");
        for (const a of c.audit) await serverAudit(tx, ctx, a.action, "entity_wallet", walletId, SUMMARY[a.action](a as never), { ...a, chainId, entityId: wallet.entityId });
      });
    },
  };
}

const SUMMARY = {
  chain_reorg_rolled_back: (a: { fromBlock: string; toBlock: string; transfers: number; finalTransfers: number }) =>
    `The chain replaced blocks ${a.fromBlock} to ${a.toBlock}: ${a.transfers} transfer(s) rolled back, ${a.finalTransfers} of them final; the new blocks are read again`,
  chain_second_read_differs: (a: { fromBlock: string; toBlock: string; added: number; removed: number }) =>
    `The second read of blocks ${a.fromBlock} to ${a.toBlock} differs from the first: ${a.added} transfer(s) added, ${a.removed} removed`,
};

// ---------------------------------------------------------------------------------------------
// Part 3: the scheduled pass.
// ---------------------------------------------------------------------------------------------

export const CHAIN_SYNC_MS = 6_000;
const LOOKBACK_MS = 86_400_000;
/** Wait after the nth failure in a row: 1, 2, 4 … minutes, at most one hour. */
export const syncRetryMs = (failures: number) => Math.min(60_000 * 2 ** Math.max(failures - 1, 0), 3_600_000);

/** An error word for the table and the screen; never a message, address or URL. */
export function syncErrorWord(e: unknown): string {
  if (!(e instanceof IngestReadError)) return "internal_error";
  const m = e.message;
  return /HTTP 429|rate.?limit/i.test(m) ? "rate_limited" : /timed out/.test(m) ? "timed_out" : /serves chain/.test(m) ? "wrong_chain" : /chain changed/.test(m) ? "chain_moving" : "source_unavailable";
}

export interface ChainSyncPass { wallets: number; added: number; finalised: number; rolledBack: number; /** Final transfers given to matching. */ handedOver: number; failed: number; stoppedForTime: boolean }
export interface ChainSyncOptions { env?: Env; clock?: () => number; deadline?: number; /** Tests only: where Base is read from. */ source?: IngestSource }

/** Base through viem, or why it is off. Live chain reads and the Base switch must both be on, and refused in tests and CI. */
function baseSource(env: Env, clock: () => number, deadline: number): IngestSource | null {
  if (env.CLEARLINE_CHAIN_LIVE !== "1" || !networkFlagOn("base", env) || !env.BASE_RPC_URL) return null;
  assertLiveChainAllowed(env);
  const http = fetchTransport({ timeoutMs: 3_000, policy: merchantChainPolicy(env) });
  return new EvmIngestSource({ network: "base", rpcUrl: env.BASE_RPC_URL, tokens: NETWORK_READ_SPECS.base.tokens, request: {
    // no request starts after the pass's time is up
    transport: (r) => { if (clock() >= deadline) throw new TransportError("timeout", "the pass is over"); return http(r); },
    limiter: new RateLimiter(DEFAULT_RATE_LIMITS["evm-rpc"], systemRuntime), retry: { ...DEFAULT_RETRY, maxAttempts: 2, maxRetryAfterMs: 1_000 }, rt: systemRuntime,
    secrets: new Secrets(Secrets.fromUrl(env.BASE_RPC_URL)), source: "evm-rpc",
  } });
}

/**
 * One pass: every Base wallet that is due, oldest first, until time is short. Each is read as a member of its workspace
 * who may reconcile (their access is checked again here); one wallet's failure never stops the others.
 */
export async function runDueChainSyncs(queue: Pick<NodePgDatabase<Record<string, never>>, "execute">, o: ChainSyncOptions = {}): Promise<ChainSyncPass | null> {
  const env = o.env ?? process.env, clock = o.clock ?? Date.now, deadline = o.deadline ?? clock() + CHAIN_SYNC_MS;
  const source = o.source ?? baseSource(env, clock, deadline);
  if (!source) return null;
  const out: ChainSyncPass = { wallets: 0, added: 0, finalised: 0, rolledBack: 0, handedOver: 0, failed: 0, stoppedForTime: false };
  // block counts from times (B109): the block time is measured once per pass, when the first wallet is due
  let sizes: ReadSizes | undefined;
  const sizesNow = async () => sizes ??= readSizes(await measureBlockTimeMs(source, NETWORK_TIMING.base), NETWORK_TIMING.base, finalityPolicyFor("base", 1, env).confirmations);
  const due = (await queue.execute(sql`select * from chain_streams_due(${new Date(clock())}, 50)`)).rows as { org_id: string; wallet_id: string; acting_user: string | null }[];
  for (const d of due) {
    if (clock() >= deadline) { out.stoppedForTime = true; break; }
    if (!d.acting_user) continue; // nobody in this workspace may reconcile: it waits for someone
    const p = (await queue.execute(sql`select * from jobs_requester_principal(${d.org_id}::uuid, ${d.acting_user})`)).rows[0] as { slug: string; user_id: string; name: string; email: string } | undefined;
    if (!p) continue;
    let ctx: TenantContext, store: PgIngestStore;
    try { ctx = await resolveTenant({ userId: p.user_id, name: p.name, email: p.email }, p.slug); store = await pgIngestStore(ctx, d.wallet_id, source.chainId); } catch { continue; }
    out.wallets++;
    let error: string | null = null, caughtUp = false;
    try {
      const startBlock = (await store.load())?.startBlock ?? await blockBefore(source, await store.readFromMs());
      const r = await syncStream(source, store, { address: store.address, startBlock, ...await sizesNow(), shouldStop: () => clock() >= deadline });
      out.added += r.added; out.finalised += r.finalised; out.rolledBack += r.rolledBack; caughtUp = r.caughtUp;
      out.handedOver += await store.handOver(source.evidence);
    } catch (e) {
      // another worker saved first, or time ran out in the middle of a read: neither is a failure of the source
      if (e instanceof StreamMovedError) caughtUp = true;
      else if (clock() >= deadline) { out.stoppedForTime = true; }
      else { error = syncErrorWord(e); out.failed++; }
    }
    await store.tried(new Date(clock()), error, caughtUp);
  }
  return out;
}
