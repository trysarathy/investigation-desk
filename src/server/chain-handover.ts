import "server-only";
import { and, asc, eq, isNull, lte, notExists, sql } from "drizzle-orm";
import { normAddress } from "@/lib/clearline/merchant/config";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import { openRows, sealRows } from "./crypto/fields";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { networkConfigOf, tokenConfigOf } from "./network-config";
import type { TenantContext } from "./tenant";

/**
 * v4 M1 part 4: final transfers of the continuous reader become chain facts (`chain_transfers`), so matching uses them
 * like any other fact: a transfer to a listed wallet waits for a person, one to an order's own address can match.
 *
 * - Only what is final, not rolled back, on a network and token this workspace works with, and as deep as the workspace's
 *   own setting. Where Base is off nothing is handed over; the transfers wait in `chain_events` and follow when it is on.
 * - A fact is known by network, transaction and log, so one the per-check reader stored first is never doubled.
 * - A fact taken back after a chain change becomes final again only in the very same block. One that came back in another
 *   block stays not final, with its exception open, until a person decides (docs/CHAIN_FINALITY.md).
 * - Taking back is not here: it is part of the rollback's own transaction (takeBackFacts in chain-verify.ts).
 */
export interface WatchedWallet { id: string; entityId: string; network: string; address: string }
export const HANDOVER_LIMIT = 1_000;
/**
 * The read a stream transfer came from, as the fact's evidence says it: eth_getLogs on the EVM networks and TRON's
 * JSON-RPC; on Solana the transfer is decoded from getTransaction (solana-source.ts, B173).
 */
const STREAM_ENDPOINT: Readonly<Record<string, string>> = { solana: "getTransaction" };

export async function handOverFinal(tx: Tx, ctx: TenantContext, w: WatchedWallet, chainId: number, from: { source: string; host: string }): Promise<number> {
  const S = t.chainStreams, E = t.chainEvents, C = t.chainTransfers;
  const net = (await networkConfigOf(tx, ctx.orgId)).find((n) => n.network === w.network && n.enabled);
  if (!net) return 0;
  const tokens = (await tokenConfigOf(tx, ctx.orgId)).filter((k) => k.network === w.network);
  // locks the stream: a rollback either waits for this, and then finds the facts, or is already saved
  const [stream] = await tx.select({ head: S.headBlock }).from(S).where(and(eq(S.orgId, ctx.orgId), eq(S.walletId, w.id), eq(S.chainId, chainId))).for("update");
  if (!stream) return 0;
  // TRON (B171): a fact keeps the block hash as TRON's blockID, without 0x (factBlockHash), and is final when solidified
  const tron = w.network === "tron";
  const hashOf = tron ? sql`substr(${E.blockHash}, 3)` : sql`${E.blockHash}`;
  const settled = tx.select({ one: sql`1` }).from(C).where(and(
    eq(C.orgId, E.orgId), eq(C.network, w.network), eq(C.txHash, E.txHash), eq(C.logIndex, E.logIndex), eq(C.source, "chain_client"),
    sql`(${C.finalised} or ${C.block} <> ${E.blockNumber} or coalesce(${C.blockHash}, ${hashOf}) <> ${hashOf})`));
  // EVM contracts do not depend on case (compared in lower case); base58 does (TRON's `T…`, B171; a Solana mint, B173), so
  // those are compared exactly
  const base58 = tron || w.network === "solana";
  const contract = base58 ? sql`${E.tokenContract}` : sql`lower(${E.tokenContract})`;
  const known = sql.join([sql`false`, ...tokens.map((k) => sql`(${contract} = ${normAddress(w.network as NetworkId, k.contract)} and ${E.decimals} = ${k.decimals})`)], sql` or `);
  const found = await tx.select().from(E).where(and(
    eq(E.orgId, ctx.orgId), eq(E.walletId, w.id), eq(E.chainId, chainId), eq(E.final, true), isNull(E.rolledBackAt),
    lte(E.blockNumber, stream.head - BigInt(net.confirmationsRequired) + 1n), sql`(${known})`, notExists(settled),
  )).orderBy(asc(E.blockNumber), asc(E.logIndex)).limit(HANDOVER_LIMIT);
  if (!found.length) return 0;
  const rows = (await openRows(tx, ctx.orgId, "chain_events", found)).map((e) => ({
    orgId: ctx.orgId, entityId: w.entityId, network: w.network, txHash: e.txHash, logIndex: e.logIndex, tokenContract: e.tokenContract, claimedSymbol: e.symbol,
    fromAddress: e.fromAddress, toAddress: w.address, amountBaseUnits: e.amountBaseUnits, decimals: e.decimals, block: Number(e.blockNumber), blockHash: tron ? e.blockHash.replace(/^0x/, "") : e.blockHash, blockTime: e.blockAt,
    confirmations: Number(stream.head - e.blockNumber + 1n), finalised: true, source: "chain_client",
    evidenceSource: from.source, evidenceHost: from.host, evidenceEndpoint: STREAM_ENDPOINT[w.network] ?? "eth_getLogs", fetchedAt: e.readAt, sourceCount: 1, finalityRule: tron ? "solidified" : "finalized_checkpoint",
  }));
  const x = (c: string) => sql.raw(`excluded."${c}"`);
  await tx.insert(C).values(await sealRows(tx, ctx.orgId, "chain_transfers", rows)).onConflictDoUpdate({
    target: [C.orgId, C.network, C.txHash, C.logIndex, C.source],
    set: {
      confirmations: x("confirmations"), finalised: x("finalised"), blockHash: x("block_hash"), evidenceSource: x("evidence_source"), evidenceHost: x("evidence_host"), evidenceEndpoint: x("evidence_endpoint"),
      fetchedAt: x("fetched_at"), sourceCount: x("source_count"), secondEvidenceSource: null, secondEvidenceHost: null, finalityRule: x("finality_rule"),
    },
  });
  return rows.length;
}
