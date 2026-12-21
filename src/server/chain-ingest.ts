import "server-only";
import { and, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import type { IngestCommit, IngestStore, RawTransferLog, StoredTransfer, StreamState } from "@/lib/clearline/chain-ingest/model";
import { StreamMovedError } from "@/lib/clearline/chain-ingest/model";
import { can } from "./authz";
import { serverAudit } from "./control";
import { openRows, sealRows } from "./crypto/fields";
import * as t from "./db/schema";
import { AccessDenied, requireEntity, type TenantContext, withTenant } from "./tenant";

/**
 * v4 M1 part 2 (drizzle/0120): one stream of the continuous chain reader, kept in Postgres. Every change is one
 * transaction in the member's own context: the stream's position, the transfers, and the audit entries (which join the
 * hash-chained audit log) are saved together or not at all. The reading itself is src/lib/clearline/chain-ingest/.
 */
export async function pgIngestStore(ctx: TenantContext, walletId: string, chainId: number): Promise<IngestStore & { address: string; network: string }> {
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
    address: wallet.address, network: wallet.network,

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
        let gone = 0, done = 0;
        for (const keys of chunks(c.rollBack)) gone += (await tx.update(E).set({ rolledBackAt: now, final: false }).where(and(live, or(...keys.map(parts)))).returning({ x: E.logIndex })).length;
        if (gone !== c.rollBack.length) throw new Error("chain ingest: a transfer to roll back is not there");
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
