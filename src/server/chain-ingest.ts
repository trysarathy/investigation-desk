import "server-only";
import { and, eq, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { EVM_CHAIN_IDS, EvmIngestSource, streamTokens } from "@/lib/clearline/chain-ingest/evm-source";
import { SOLANA_CHAIN_ID, SolanaIngestSource } from "@/lib/clearline/chain-ingest/solana-source";
import { TRON_CHAIN_ID, TronIngestSource } from "@/lib/clearline/chain-ingest/tron-source";
import { type IngestCommit, IngestReadError, RangeTooLargeError, type IngestSource, type IngestStore, type RawTransferLog, type StoredTransfer, StreamMovedError, type StreamState } from "@/lib/clearline/chain-ingest/model";
import { blockBefore, syncStream } from "@/lib/clearline/chain-ingest/sync";
import { NETWORK_TIMING, type ReadSizes, measureBlockTimeMs, readSizes } from "@/lib/clearline/chain-ingest/timing";
import { NETWORK_READ_SPECS, finalityPolicyFor, networkFlagOn } from "@/lib/clearline/merchant/chain";
import { TRONGRID_DEFAULT_BASE_URL } from "@/lib/clearline/merchant/chain/tron";
import { TOKENS } from "@/lib/clearline/merchant/config";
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

/**
 * The chain a wallet's stream is read from: the EVM networks by their chain id, TRON by its own (B171, the id TRON's
 * JSON-RPC answers to eth_chainId, checked in tron-source.ts), Solana by Clearline's own number (B173, solana-source.ts;
 * Solana has no chain id). Anything else has no stream. Having a stream id does not put a network in the scheduled
 * pass: chain_streams_due names the networks it may return (Solana is not one of them yet, B124).
 */
export function streamChainIdOf(network: string): number | undefined {
  if (network === "tron") return TRON_CHAIN_ID;
  if (network === "solana") return SOLANA_CHAIN_ID;
  return (EVM_CHAIN_IDS as Record<string, number | undefined>)[network];
}

/**
 * A stream block hash as the per-check reader writes it into a fact (B171): TRON's JSON-RPC gives `0x…`, but TRON's
 * own `blockID` (wallet/getblock, which the per-check reader keeps) has no `0x`, so a TRON hash loses it. Then the same
 * block is the same text whichever reader saw it, and a replaced block is found by either. EVM hashes are unchanged.
 */
export function factBlockHash(network: string, blockHash: string): string {
  return network === "tron" ? blockHash.replace(/^0x/, "") : blockHash;
}

export async function pgIngestStore(ctx: TenantContext, walletId: string, chainId: number): Promise<PgIngestStore> {
  if (!can(ctx.role, "merchant_reconcile")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const tenant = { userId: ctx.userId, orgId: ctx.orgId };
  const [wallet] = await withTenant(tenant, (tx) => tx.select().from(t.entityWallets)
    .where(and(eq(t.entityWallets.orgId, ctx.orgId), eq(t.entityWallets.id, walletId), eq(t.entityWallets.status, "active"))), { read: true });
  if (!wallet) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, wallet.entityId);
  // one stream is one wallet on ITS network: a source of another chain never writes into it (B117)
  if (streamChainIdOf(wallet.network) !== chainId) throw new Error(`a ${wallet.network} wallet is not read from chain ${chainId}`);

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
        await takeBackFacts(tx, ctx, wallet.entityId, wallet.network as NetworkId, gone.map((g) => ({ ...g, blockHash: factBlockHash(wallet.network, g.blockHash) })), now);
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
  if (e instanceof RangeTooLargeError) return "too_many_reads"; // B174: even one block holds more than the pass may read
  const m = e.message;
  return /HTTP 429|rate.?limit/i.test(m) ? "rate_limited" : /timed out/.test(m) ? "timed_out" : /serves chain/.test(m) ? "wrong_chain" : /chain changed/.test(m) ? "chain_moving" : "source_unavailable";
}

export interface ChainSyncPass { wallets: number; added: number; finalised: number; rolledBack: number; /** Final transfers given to matching. */ handedOver: number; failed: number; stoppedForTime: boolean }
export interface ChainSyncOptions {
  env?: Env; clock?: () => number; deadline?: number;
  /** Tests only: where Base is read from. */ source?: IngestSource;
  /** Tests only: where each network is read from. */ sources?: Partial<Record<StreamNetwork, IngestSource>>;
}

/** The networks the continuous reader follows: four through the one EVM adapter (B117, B118, B119), TRON through its own JSON-RPC (B172), Solana through its RPC (B174). */
export const STREAM_NETWORKS = ["base", "arbitrum_one", "ethereum", "polygon", "tron", "solana"] as const satisfies readonly (keyof typeof NETWORK_TIMING)[];
export type StreamNetwork = (typeof STREAM_NETWORKS)[number];
const isStreamNetwork = (n: string): n is StreamNetwork => (STREAM_NETWORKS as readonly string[]).includes(n);

/**
 * One network through viem, or null when it is off. Live chain reads, the network's own switch (CLEARLINE_CHAIN_BASE,
 * CLEARLINE_CHAIN_ARBITRUM_ONE, CLEARLINE_CHAIN_POLYGON) and its RPC address (BASE_RPC_URL, ARBITRUM_ONE_RPC_URL, POLYGON_RPC_URL) must all be set; refused in
 * tests and CI. Ethereum has no network switch (its per-check reads are on whenever ETHEREUM_RPC_URL is set, rc7), so
 * following it continuously needs its own switch, CLEARLINE_CHAIN_STREAM_ETHEREUM=1 (B118): setting a key that already
 * works for chain checks never starts the continuous reader by itself.
 */
export function streamSwitchOn(network: StreamNetwork, env: Env): boolean {
  // TRON's per-check reads are on whenever TRONGRID_API_KEY is set, so following it continuously has its own switch (B172)
  if (network === "tron") return env.CLEARLINE_CHAIN_STREAM_TRON === "1";
  // Solana needs its network switch (CLEARLINE_CHAIN_SOLANA) AND its own stream switch: what a busy wallet costs is not
  // measured live yet (B124, B174), so turning on Solana's per-check reads never starts the continuous reader
  if (network === "solana") return networkFlagOn("solana", env) && env.CLEARLINE_CHAIN_STREAM_SOLANA === "1";
  return networkFlagOn(network, env) && (network !== "ethereum" || env.CLEARLINE_CHAIN_STREAM_ETHEREUM === "1");
}

/**
 * Where TRON is read continuously (B172): TronGrid's JSON-RPC, `https://api.trongrid.io/jsonrpc`
 * (https://developers.tron.network/reference/json-rpc-api-overview), or the same path on TRONGRID_BASE_URL. Its key goes
 * in the `TRON-PRO-API-KEY` header (https://developers.tron.network/reference/rate-limits); without a key TronGrid allows
 * only 300 credits a second shared by everyone, so the continuous reader needs TRONGRID_API_KEY.
 */
export function tronStreamUrl(env: Env): string {
  return `${(env.TRONGRID_BASE_URL || TRONGRID_DEFAULT_BASE_URL).replace(/\/+$/, "")}/jsonrpc`;
}

/**
 * Reads one Solana span may cost in the scheduled pass (B174): at most 3 pages of 1,000 signatures
 * (getSignaturesForAddress, https://solana.com/developers/docs/rpc/http/getsignaturesforaddress) and 100 getTransaction
 * reads. More becomes RangeTooLargeError, the sync halves the span, and a span of one slot that is still too much fails
 * the wallet's try ("too_many_reads", retried later with a growing wait) instead of spending the provider's quota.
 */
export const SOLANA_STREAM_LIMITS = { maxSignaturePages: 3, maxTransactions: 100 } as const;

function streamSource(network: StreamNetwork, env: Env, clock: () => number, deadline: number): IngestSource | null {
  const tron = network === "tron", key = env.TRONGRID_API_KEY;
  const rpcUrl = tron ? (key ? tronStreamUrl(env) : undefined) : env[NETWORK_READ_SPECS[network].primaryEnv];
  if (env.CLEARLINE_CHAIN_LIVE !== "1" || !streamSwitchOn(network, env) || !rpcUrl) return null;
  assertLiveChainAllowed(env);
  const http = fetchTransport({ timeoutMs: 3_000, policy: merchantChainPolicy(env) });
  const kind = tron ? "trongrid" : network === "solana" ? "solana-rpc" : "evm-rpc";
  const request = {
    // no request starts after the pass's time is up
    transport: (r: Parameters<typeof http>[0]) => { if (clock() >= deadline) throw new TransportError("timeout", "the pass is over"); return http(r); },
    limiter: new RateLimiter(DEFAULT_RATE_LIMITS[kind], systemRuntime), retry: { ...DEFAULT_RETRY, maxAttempts: 2, maxRetryAfterMs: 1_000 }, rt: systemRuntime,
    secrets: new Secrets(tron ? [key, ...Secrets.fromUrl(rpcUrl)] : Secrets.fromUrl(rpcUrl)), source: tron ? "tron-rpc" : kind,
  };
  if (network === "tron") return new TronIngestSource({ rpcUrl, tokens: TOKENS.filter((k) => k.network === "tron"), request, headers: { "TRON-PRO-API-KEY": key! } });
  if (network === "solana") return new SolanaIngestSource({ rpcUrl, tokens: NETWORK_READ_SPECS.solana.tokens, request, ...SOLANA_STREAM_LIMITS });
  return new EvmIngestSource({ network, rpcUrl, tokens: streamTokens(network), request });
}

/**
 * One pass: every due wallet on a network that is on, oldest first, until time is short. Each is read as a member of
 * its workspace who may reconcile (their access is checked again here); one wallet's failure never stops the others.
 * A wallet on a network that is off waits, untouched.
 */
export async function runDueChainSyncs(queue: Pick<NodePgDatabase<Record<string, never>>, "execute">, o: ChainSyncOptions = {}): Promise<ChainSyncPass | null> {
  const env = o.env ?? process.env, clock = o.clock ?? Date.now, deadline = o.deadline ?? clock() + CHAIN_SYNC_MS;
  const sources: Partial<Record<StreamNetwork, IngestSource>> = o.sources ?? (o.source ? { base: o.source } : {});
  if (!o.sources && !o.source) for (const n of STREAM_NETWORKS) { const s = streamSource(n, env, clock, deadline); if (s) sources[n] = s; }
  if (Object.keys(sources).length === 0) return null;
  const out: ChainSyncPass = { wallets: 0, added: 0, finalised: 0, rolledBack: 0, handedOver: 0, failed: 0, stoppedForTime: false };
  // block counts from times (B109): each network's block time is measured once per pass, when its first wallet is due
  const sizes = new Map<StreamNetwork, Promise<ReadSizes>>();
  const sizesFor = (n: StreamNetwork, source: IngestSource) => {
    let s = sizes.get(n);
    if (!s) { s = measureBlockTimeMs(source, NETWORK_TIMING[n]).then((ms) => readSizes(ms, NETWORK_TIMING[n], finalityPolicyFor(n, 1, env).confirmations)); sizes.set(n, s); }
    return s;
  };
  // only wallets of networks that are on (B172): a wallet of a network that is off is never picked, so it can never
  // fill the 50 places ahead of wallets that can be read
  const on = sql.raw(`array[${Object.keys(sources).map((n) => `'${n.replace(/[^a-z_]/g, "")}'`).join(",")}]::text[]`);
  const due = (await queue.execute(sql`select * from chain_streams_due(${new Date(clock())}, 50, ${on})`)).rows as { org_id: string; wallet_id: string; network: string; acting_user: string | null }[];
  for (const d of due) {
    if (clock() >= deadline) { out.stoppedForTime = true; break; }
    if (!d.acting_user) continue; // nobody in this workspace may reconcile: it waits for someone
    const net = d.network, source = isStreamNetwork(net) ? sources[net] : undefined;
    if (!source || !isStreamNetwork(net)) continue; // its network is off in this deployment: it waits
    const p = (await queue.execute(sql`select * from jobs_requester_principal(${d.org_id}::uuid, ${d.acting_user})`)).rows[0] as { slug: string; user_id: string; name: string; email: string } | undefined;
    if (!p) continue;
    let ctx: TenantContext, store: PgIngestStore;
    try { ctx = await resolveTenant({ userId: p.user_id, name: p.name, email: p.email }, p.slug); store = await pgIngestStore(ctx, d.wallet_id, source.chainId); } catch { continue; }
    out.wallets++;
    let error: string | null = null, caughtUp = false;
    try {
      const startBlock = (await store.load())?.startBlock ?? await blockBefore(source, await store.readFromMs());
      const r = await syncStream(source, store, { address: store.address, startBlock, ...await sizesFor(net, source), shouldStop: () => clock() >= deadline });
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
