/**
 * v4 M1: one sync run of one stream (founder brief §1 and §2): follow the chain from a saved cursor, notice when it
 * changed, and call a transfer final only after a second read. No clock and no database here: the source and the store
 * are given.
 *
 * Each run, in this order:
 * 1. Is the chain still the one we read? The block at the cursor must still have the hash we saved. A block's hash
 *    covers every block before it, so one equal hash proves everything below it is unchanged. When it differs, walk back
 *    through the saved checkpoints to one that still holds, roll back every transfer after it, and read on from there.
 *    A source that does not have the block is behind, not changed: nothing is rolled back.
 * 2. Second read. Blocks that are deep enough AND at or below the network's own finalised block are read again. Only
 *    transfers that come back in the same block become final. This also finds what a source left out the first time.
 * 3. First read of new blocks, in spans the source accepts (halved when it refuses one).
 * Every step is saved as one change with the cursor, so a run can stop anywhere and the next one continues.
 */
import { type BlockRef, type IngestAudit, IngestReadError, type IngestSource, type IngestStore, type IngestedTransfer, RangeTooLargeError, type StoredTransfer, type StreamState, transferKey } from "./model";

export interface SyncOptions {
  address: string;
  /** First block to read when the stream is new. */
  startBlock: bigint;
  /** Blocks on top before a transfer can be final (the network's configured depth). The network's own finalised block must agree. */
  finalDepth: number;
  /** Stay this many blocks behind the head: nodes behind one address are not all equally far. */
  headLag?: bigint;
  /** Widest span asked for in one read; shrinks by itself. */
  maxSpan?: bigint;
  /** Most spans read in one run (first and second reads each), so one long backfill does not hold up the others. */
  maxSteps?: number;
  /** Checkpoints kept. Older ones thin out, so a few of them reach far back. */
  keepCheckpoints?: number;
  /** Asked before each step: true ends the run there. What was saved stays; the next run goes on. */
  shouldStop?: () => boolean;
}

export interface SyncResult {
  state: StreamState;
  added: number; finalised: number; rolledBack: number;
  /** The first read has reached the newest block this run allows. */
  caughtUp: boolean;
  /** Set when the source had fewer blocks than we already read; nothing was changed. */
  behind: boolean;
  audit: IngestAudit[];
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * Add a checkpoint (newest first), then thin the list: the newest half stays, every other one of the older half goes,
 * until few enough. The newest one at or below `pin` (the final block) always stays, so a change among unfinished
 * blocks never rolls back a finished one.
 */
export function withCheckpoint(list: readonly BlockRef[], add: BlockRef, pin: bigint, keep: number): BlockRef[] {
  let out = [add, ...list.filter((c) => c.number !== add.number)].sort((a, b) => (a.number > b.number ? -1 : 1));
  const pinned = out.find((c) => c.number <= pin);
  while (out.length > keep) {
    const half = Math.floor(out.length / 2);
    const next = out.filter((c, i) => i < half || (i - half) % 2 === 0 || i === out.length - 1 || c === pinned);
    if (next.length === out.length) break;
    out = next;
  }
  return out;
}

export async function syncStream(source: IngestSource, store: IngestStore, o: SyncOptions): Promise<SyncResult> {
  const stop = o.shouldStop ?? (() => false);
  const headLag = o.headLag ?? 25n, maxSteps = o.maxSteps ?? 50, keep = Math.max(o.keepCheckpoints ?? 32, 4);
  let span = o.maxSpan ?? 2_000n;
  if (o.startBlock < 0n || headLag < 0n || span < 1n || !Number.isInteger(o.finalDepth) || o.finalDepth < 1) throw new Error("syncStream: impossible options");
  await source.check();
  let s: StreamState = (await store.load()) ?? { version: 0, startBlock: o.startBlock, cursor: o.startBlock - 1n, finalTo: o.startBlock - 1n, checkpoints: [], head: 0n };
  const audit: IngestAudit[] = [];
  let added = 0, finalised = 0, rolledBack = 0;

  const save = async (next: Omit<StreamState, "version">, c: { add?: readonly IngestedTransfer[]; rollBack?: readonly string[]; finalise?: readonly string[]; audit?: IngestAudit[] } = {}) => {
    const state = { ...next, version: s.version + 1 };
    await store.commit({ expectVersion: s.version, state, add: c.add ?? [], rollBack: c.rollBack ?? [], finalise: c.finalise ?? [], audit: c.audit ?? [] });
    s = state;
    added += c.add?.length ?? 0; finalised += c.finalise?.length ?? 0; rolledBack += c.rollBack?.length ?? 0; audit.push(...(c.audit ?? []));
  };

  /** Read [from, to at most]; the last block must have the same hash before and after, or the chain moved under us. */
  const readSpan = async (from: bigint, upTo: bigint): Promise<{ to: BlockRef; found: IngestedTransfer[] }> => {
    for (;;) {
      const to = min(upTo, from + span - 1n);
      const before = await source.block(to);
      if (!before) throw new IngestReadError("the source does not have a block it should have");
      let found: IngestedTransfer[];
      try { found = await source.transfers(o.address, from, to); } catch (e) {
        if (!(e instanceof RangeTooLargeError) || to === from) throw e;
        span = max((to - from + 1n) / 2n, 1n);
        continue;
      }
      if ((await source.block(to))?.hash !== before.hash) throw new IngestReadError("the chain changed during a read; nothing from it was saved");
      return { to: { number: before.number, hash: before.hash }, found };
    }
  };

  // The finalised block first: read after the head it could be a newer answer than the head we check depth with.
  const networkFinal = await source.finalized();
  const head = await source.head();

  // 1. still the same chain?
  if (s.checkpoints.length > 0) {
    let good: BlockRef | undefined;
    for (const [i, c] of s.checkpoints.entries()) {
      const now = await source.block(c.number);
      // the newest one missing: the source is behind. An older one missing while a newer height answered: do not guess.
      if (!now) {
        if (i === 0) return { state: s, added, finalised, rolledBack, caughtUp: false, behind: true, audit };
        throw new IngestReadError("the source does not have a block it should have");
      }
      if (now.hash === c.hash) { good = c; break; }
    }
    const saved = good?.number ?? s.startBlock - 1n;
    if (saved < s.cursor) {
      const doubtful = await store.active(saved + 1n, s.cursor);
      // the saved blocks can lie far apart: a transfer whose own block still holds proves everything up to it, so it is
      // not rolled back only to be read again. Halving works because blocks hold up to one height and not after it.
      const blocks = [...new Map(doubtful.map((t) => [t.blockNumber, { number: t.blockNumber, hash: t.blockHash }])).values()].sort((a, b) => (a.number < b.number ? -1 : 1));
      for (let lo = 0, hi = blocks.length; lo < hi;) {
        const mid = (lo + hi) >> 1;
        if ((await source.block(blocks[mid].number))?.hash === blocks[mid].hash) { good = blocks[mid]; lo = mid + 1; } else hi = mid;
      }
      const holds = good?.number ?? s.startBlock - 1n, finalTo = min(s.finalTo, holds);
      const gone = doubtful.filter((t) => t.blockNumber > holds);
      const kept = s.checkpoints.filter((c) => c.number <= holds);
      await save({ ...s, head, cursor: holds, finalTo, checkpoints: good ? withCheckpoint(kept, good, finalTo, keep) : kept }, {
        rollBack: gone.map(transferKey),
        audit: [{ action: "chain_reorg_rolled_back", fromBlock: (holds + 1n).toString(), toBlock: s.cursor.toString(), transfers: gone.length, finalTransfers: gone.filter((g) => g.final).length }],
      });
    }
  }

  // 2. second read of what is now final. Without the network's own finalised block nothing becomes final.
  const finalLimit = networkFinal === null ? s.finalTo : min(min(networkFinal, head - BigInt(o.finalDepth) + 1n), s.cursor);
  for (let step = 0; step < maxSteps && s.finalTo < finalLimit && !stop(); step++) {
    const from = s.finalTo + 1n;
    const { to, found } = await readSpan(from, finalLimit);
    const had = new Map<string, StoredTransfer>((await store.active(from, to.number)).map((t) => [transferKey(t), t]));
    const now = new Map(found.map((t) => [transferKey(t), t]));
    const same = (k: string) => had.get(k)?.blockHash === now.get(k)?.blockHash;
    const missing = [...had.keys()].filter((k) => !same(k)), extra = [...now.keys()].filter((k) => !same(k));
    await save({ ...s, head, finalTo: to.number, checkpoints: withCheckpoint(s.checkpoints, to, to.number, keep) }, {
      rollBack: missing, add: extra.map((k) => now.get(k)!), finalise: [...now.keys()],
      audit: missing.length + extra.length ? [{ action: "chain_second_read_differs", fromBlock: from.toString(), toBlock: to.number.toString(), added: extra.length, removed: missing.length }] : [],
    });
  }

  // 3. new blocks
  const newest = head - headLag;
  for (let step = 0; step < maxSteps && s.cursor < newest && !stop(); step++) {
    const { to, found } = await readSpan(s.cursor + 1n, newest);
    await save({ ...s, head, cursor: to.number, checkpoints: withCheckpoint(s.checkpoints, to, s.finalTo, keep) }, { add: found });
  }
  return { state: s, added, finalised, rolledBack, caughtUp: s.cursor >= newest, behind: false, audit };
}

/**
 * A block no later than `timeMs` and at most `slackMs` earlier: where a backfill starts. Guesses from the times on both
 * sides, and halves every second step, because block times change (Base went from 2 s to 200 ms).
 */
export async function blockBefore(source: IngestSource, timeMs: number, slackMs = 3_600_000): Promise<bigint> {
  const at = async (n: bigint) => {
    const b = await source.block(n);
    if (!b) throw new IngestReadError("the source does not have an old block; it may keep recent blocks only");
    return { n, t: b.timestampMs };
  };
  let hi = await at(await source.head()), lo = await at(0n);
  if (hi.t <= timeMs) return hi.n;
  for (let step = 0; hi.n - lo.n > 1n && timeMs - lo.t > slackMs; step++) {
    const guess = step % 2 === 0 ? lo.n + BigInt(Math.floor(Number(hi.n - lo.n) * ((timeMs - lo.t) / (hi.t - lo.t)))) : (lo.n + hi.n) / 2n;
    const mid = await at(max(lo.n + 1n, min(guess, hi.n - 1n)));
    if (mid.t <= timeMs) lo = mid; else hi = mid;
  }
  return lo.n;
}
