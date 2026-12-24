/**
 * v4 M1: size the continuous reader by TIME, not by block count (decision B109). A block count means different things
 * when a network changes speed: Base announced a move from one block every 2 s to five a second ("Denim"), so 2,000
 * blocks are either about 67 minutes or under 7. The reader therefore measures the block time from the chain itself
 * and turns fixed times into block counts.
 *
 * Checked on 22 Dec 2026 (Base docs):
 * - Denim "moves Base block production from one canonical block every two seconds to five complete canonical blocks
 *   per second": https://docs.base.org/upgrades/denim/overview. So Base's block time is between 200 ms and 2 s.
 * - A Base transaction is in a batch posted to Ethereum after about 2 minutes and that batch is final on Ethereum after
 *   about 20 minutes (older than 2 epochs, 64 L1 blocks):
 *   https://docs.base.org/specifications/transactions/transaction-finality
 *
 * Arbitrum One, checked on 22 Dec 2026 (Arbitrum docs), decision B117:
 * - "On Arbitrum One, `B` is 250ms" (nominal block time), and under load "up to a cap of 8 blocks per second" (125 ms):
 *   https://docs.arbitrum.io/how-arbitrum-works/deep-dives/sequencer. Its blocks are not slower than nominal when the
 *   chain is busy; when it is quieter, a slower real block only makes these block counts cover MORE time (safer).
 * - The `finalized` tag is reached after "Time to post the batch, plus Ethereum finality" (Ethereum: "~2 epochs, ~13
 *   min"), and is the tag recommended for crediting deposits:
 *   https://docs.arbitrum.io/how-arbitrum-works/reference/finality-and-reorgs. 20 minutes, like Base, and the node's
 *   own `finalized` block must also be reached (finalized_tag in networks.ts).
 *
 * Ethereum, checked on 22 Dec 2026 (ethereum.org), decision B118:
 * - "Time in proof-of-stake Ethereum is divided into slots (12 seconds) and epochs (32 slots)":
 *   https://ethereum.org/developers/docs/consensus-mechanisms/pos/. One block at most per slot; a missed slot only makes
 *   the real block time LONGER, which makes these block counts cover more time (safer), so 12 s is both ends.
 * - "each checkpoint is finalized about two epochs after it is proposed":
 *   https://ethereum.org/developers/docs/consensus-mechanisms/pos/gasper/. Two epochs = 64 slots = 12.8 minutes; the
 *   node's own `finalized` block must also be reached (sync.ts always reads it).
 *
 * Polygon PoS, checked on 22 Dec 2026 (Polygon docs), decision B119:
 * - "deterministic finality is now achieved in 2 to 5 seconds" after Heimdall v2, "thanks to 1 to 2 second block
 *   times", and "Milestones typically finalize a transaction within 2 to 5 seconds"; the `finalized` tag of
 *   eth_getBlockByNumber gives "the most recently finalized block": https://docs.polygon.technology/pos/concepts/finality/finality.
 *   So the block time is between 1 s and 2 s. The reader waits 5 minutes (60 times the documented worst case, because
 *   Polygon had deep reorgs before milestones) AND the node's own `finalized` block.
 *
 * TRON, checked on 24 Dec 2026 (TRON docs), decision B172:
 * - "TRON's average block generation interval is approximately 3 seconds", one slot "every 3 seconds"; a block is
 *   irreversible (solidified) once at least 70% of the 27 active SRs, 19 of them, have built at or above it:
 *   https://tronprotocol.github.io/documentation-en/mechanism-algorithm/dpos/ . "missed slots, maintenance, and network
 *   delay can make the gap between actual blocks longer": https://developers.tron.network/docs/block . A longer real
 *   block only makes these block counts cover MORE time (safer), so 3 s is both ends; 19 blocks of 3 s is the wait, and
 *   the node's own `finalized` (solidified) block must also be reached.
 *
 * Solana, checked on 24 Dec 2026 (Solana's docs), decision B174 (a "block" here is a slot):
 * - "The target slot time on mainnet is 200ms", observed slots slightly longer; since Alpenglow replaced TowerBFT on
 *   mainnet (21 Oct 2026) a block is finalized in about 150 ms, before it "took about 32 slots to finalize":
 *   https://solana.com/developers/docs/defi/finality . [ASSUMPTION] slowest 400 ms (the pre-Alpenglow target): a slower
 *   chain only makes the slot counts cover more time. The reader still waits 32 slots of the fastest time AND the node's
 *   own `finalized` slot, so the old rule stays as a margin.
 *
 * Safety: the measured time is clamped to the documented range, and anything that cannot be measured counts as the
 * FASTEST documented block time, which gives the deepest wait. The depth here only adds to the network's own floor
 * (network_config, raised by the environment); the reader still also needs the node's own finalised block.
 */
import type { IngestSource } from "./model";

export interface NetworkTiming {
  /** Documented block time range, in milliseconds. */
  fastestMs: number;
  slowestMs: number;
  /** How long after its block a transfer may be called final, before the node's own finalised block is also checked. */
  finalAfterMs: number;
}

/** The networks read continuously (B117, B118, B119, B172, B174). */
export const NETWORK_TIMING = {
  base: { fastestMs: 200, slowestMs: 2_000, finalAfterMs: 20 * 60_000 },
  arbitrum_one: { fastestMs: 125, slowestMs: 250, finalAfterMs: 20 * 60_000 },
  ethereum: { fastestMs: 12_000, slowestMs: 12_000, finalAfterMs: 2 * 32 * 12_000 },
  polygon: { fastestMs: 1_000, slowestMs: 2_000, finalAfterMs: 5 * 60_000 },
  tron: { fastestMs: 3_000, slowestMs: 3_000, finalAfterMs: 19 * 3_000 },
  solana: { fastestMs: 200, slowestMs: 400, finalAfterMs: 32 * 200 },
} as const satisfies Record<string, NetworkTiming>;

/** The times the reader works in, whatever the block speed. */
export const READ_TIMES = {
  /** Stay this far behind the newest block: not every node behind one address has it yet. */
  headLagMs: 10_000,
  /** One log read covers at most this much chain time. Providers that refuse a span get a smaller one (sync.ts). */
  spanMs: 10 * 60_000,
  /** Blocks compared when measuring: enough that whole-second timestamps still give a block time within 1%. */
  sampleBlocks: 1_000n,
} as const;

/** Largest span asked for at all: the widest documented provider limit we found (QuickNode paid, evm-source.ts). */
export const MAX_SPAN_BLOCKS = 10_000n;

/**
 * The block time from the chain: (time of the head - time of a block `sampleBlocks` lower) / blocks between. Clamped to
 * the network's documented range; the fastest one when it cannot be measured (too few blocks, a block missing, clocks
 * that run backwards).
 */
export async function measureBlockTimeMs(source: Pick<IngestSource, "head" | "block">, timing: NetworkTiming, sampleBlocks = READ_TIMES.sampleBlocks): Promise<number> {
  const clamp = (ms: number) => Math.min(Math.max(ms, timing.fastestMs), timing.slowestMs);
  const head = await source.head();
  const blocks = head < sampleBlocks ? head : sampleBlocks;
  if (blocks < 1n) return timing.fastestMs;
  const [top, low] = await Promise.all([source.block(head), source.block(head - blocks)]);
  if (!top || !low || top.timestampMs <= low.timestampMs) return timing.fastestMs;
  return clamp((top.timestampMs - low.timestampMs) / Number(blocks));
}

export interface ReadSizes { headLag: bigint; maxSpan: bigint; finalDepth: number }

const blocksIn = (ms: number, blockTimeMs: number) => Math.ceil(ms / blockTimeMs);

/**
 * Block counts for one run. `floorDepth` is the network's configured depth (never lowered here); the time rule can
 * only raise it.
 */
export function readSizes(blockTimeMs: number, timing: NetworkTiming, floorDepth: number): ReadSizes {
  if (!(blockTimeMs > 0) || !Number.isInteger(floorDepth) || floorDepth < 1) throw new Error("readSizes: impossible input");
  const bt = Math.min(Math.max(blockTimeMs, timing.fastestMs), timing.slowestMs);
  const span = BigInt(blocksIn(READ_TIMES.spanMs, bt));
  return {
    headLag: BigInt(Math.max(blocksIn(READ_TIMES.headLagMs, bt), 2)),
    maxSpan: span > MAX_SPAN_BLOCKS ? MAX_SPAN_BLOCKS : span,
    finalDepth: Math.max(floorDepth, blocksIn(timing.finalAfterMs, bt)),
  };
}
