import { describe, expect, it } from "vitest";
import { MAX_SPAN_BLOCKS, NETWORK_TIMING, measureBlockTimeMs, readSizes } from "@/lib/clearline/chain-ingest/timing";

const base = NETWORK_TIMING.base;

/** A chain whose block n is at `startMs + n * stepMs`, with timestamps cut to whole seconds like an EVM node's. */
const chain = (head: bigint, stepMs: number, more: { missing?: bigint; backwards?: boolean } = {}) => ({
  head: async () => head,
  block: async (n: bigint) => {
    if (n === more.missing || n > head) return null;
    const ms = 1_760_000_000_000 + Number(n) * stepMs * (more.backwards ? -1 : 1);
    return { number: n, hash: `0x${n.toString(16)}` as `0x${string}`, timestampMs: Math.floor(ms / 1000) * 1000 };
  },
});

describe("v4 M1: the reader sizes its reads by time (B109)", () => {
  it("measures 200 ms and 2 s blocks from whole-second timestamps", async () => {
    expect(await measureBlockTimeMs(chain(5_000_000n, 200), base)).toBeCloseTo(200, 0);
    expect(await measureBlockTimeMs(chain(5_000_000n, 2_000), base)).toBe(2_000);
  });

  it("keeps a measurement inside the documented range", async () => {
    expect(await measureBlockTimeMs(chain(5_000_000n, 50), base)).toBe(200);
    expect(await measureBlockTimeMs(chain(5_000_000n, 12_000), base)).toBe(2_000);
  });

  it("counts as the fastest (the deepest wait) whatever it cannot measure", async () => {
    expect(await measureBlockTimeMs(chain(0n, 2_000), base)).toBe(200);
    expect(await measureBlockTimeMs(chain(5_000_000n, 2_000, { missing: 4_999_000n }), base)).toBe(200);
    expect(await measureBlockTimeMs(chain(5_000_000n, 2_000, { backwards: true }), base)).toBe(200);
    // a young chain: compares what it has
    expect(await measureBlockTimeMs(chain(300n, 2_000), base)).toBe(2_000);
  });

  it("turns the same times into different block counts", () => {
    // 200 ms: 10 s behind = 50 blocks, 10 min per read = 3,000 blocks, 20 min to final = 6,000 blocks
    expect(readSizes(200, base, 1)).toEqual({ headLag: 50n, maxSpan: 3_000n, finalDepth: 6_000 });
    // 2 s: the same times in a tenth of the blocks
    expect(readSizes(2_000, base, 1)).toEqual({ headLag: 5n, maxSpan: 300n, finalDepth: 600 });
  });

  it("never waits less than the configured depth, and never asks for more than the widest provider span", () => {
    expect(readSizes(200, base, 9_000).finalDepth).toBe(9_000);
    expect(readSizes(2_000, base, 64).finalDepth).toBe(600);
    expect(readSizes(1, { fastestMs: 1, slowestMs: 10, finalAfterMs: 1_000 }, 1).maxSpan).toBe(MAX_SPAN_BLOCKS);
    expect(readSizes(1, { fastestMs: 1, slowestMs: 10, finalAfterMs: 1_000 }, 1).headLag).toBeGreaterThanOrEqual(2n);
  });

  it("refuses impossible input", () => {
    expect(() => readSizes(0, base, 1)).toThrow();
    expect(() => readSizes(200, base, 0)).toThrow();
    expect(() => readSizes(Number.NaN, base, 1)).toThrow();
  });
});

describe("v4 M7: Arbitrum One on the same rule (B117)", () => {
  const arb = NETWORK_TIMING.arbitrum_one;
  it("measures 250 ms blocks and counts anything it cannot measure as 8 a second", async () => {
    expect(await measureBlockTimeMs(chain(300_000_000n, 250), arb)).toBeCloseTo(250, 0);
    expect(await measureBlockTimeMs(chain(300_000_000n, 2_000), arb)).toBe(250);
    expect(await measureBlockTimeMs(chain(0n, 250), arb)).toBe(125);
  });
  it("waits 20 minutes before a transfer can be final: 4,800 blocks at 250 ms, 9,600 at 125 ms", () => {
    expect(readSizes(250, arb, 1)).toEqual({ headLag: 40n, maxSpan: 2_400n, finalDepth: 4_800 });
    expect(readSizes(125, arb, 1)).toEqual({ headLag: 80n, maxSpan: 4_800n, finalDepth: 9_600 });
  });
});

describe("v4 M7: Ethereum on the same rule (B118)", () => {
  const eth = NETWORK_TIMING.ethereum;
  it("counts 12-second slots, whatever it measures", async () => {
    expect(await measureBlockTimeMs(chain(24_000_000n, 12_000), eth)).toBe(12_000);
    // missed slots make blocks rarer; the reader still counts 12 s, so its block counts cover more time, never less
    expect(await measureBlockTimeMs(chain(24_000_000n, 13_000), eth)).toBe(12_000);
    expect(await measureBlockTimeMs(chain(0n, 12_000), eth)).toBe(12_000);
  });
  it("waits two epochs (64 slots) before a transfer can be final, and never less than the configured depth", () => {
    expect(readSizes(12_000, eth, 12)).toEqual({ headLag: 2n, maxSpan: 50n, finalDepth: 64 });
    expect(readSizes(12_000, eth, 100)).toMatchObject({ finalDepth: 100 });
  });
});

describe("v4 M7: Polygon PoS on the same rule (B119)", () => {
  const pol = NETWORK_TIMING.polygon;
  it("measures 2-second blocks and counts anything it cannot measure as 1 a second", async () => {
    expect(await measureBlockTimeMs(chain(80_000_000n, 2_000), pol)).toBeCloseTo(2_000, 0);
    expect(await measureBlockTimeMs(chain(80_000_000n, 500), pol)).toBe(1_000); // faster than documented: clamped
    expect(await measureBlockTimeMs(chain(0n, 2_000), pol)).toBe(1_000);
  });
  it("waits 5 minutes before a transfer can be final, never less than the configured 128 confirmations", () => {
    expect(readSizes(1_000, pol, 128)).toEqual({ headLag: 10n, maxSpan: 600n, finalDepth: 300 });
    expect(readSizes(2_000, pol, 128)).toEqual({ headLag: 5n, maxSpan: 300n, finalDepth: 150 });
    expect(readSizes(2_000, pol, 500)).toMatchObject({ finalDepth: 500 });
  });

  it("TRON (B172): 3 s blocks, 4 blocks behind the head, 19 to wait; a slower chain never lowers the wait", () => {
    const tron = NETWORK_TIMING.tron;
    expect(readSizes(3_000, tron, 19)).toEqual({ headLag: 4n, maxSpan: 200n, finalDepth: 19 });
    expect(readSizes(9_000, tron, 19)).toEqual({ headLag: 4n, maxSpan: 200n, finalDepth: 19 }); // clamped to 3 s
    expect(readSizes(3_000, tron, 40)).toMatchObject({ finalDepth: 40 });
  });

  it("Solana (B174): 200 ms slots, 50 slots behind the head, 32 to wait; a slower chain never lowers the wait", () => {
    const sol = NETWORK_TIMING.solana;
    expect(readSizes(200, sol, 1)).toEqual({ headLag: 50n, maxSpan: 3_000n, finalDepth: 32 });
    expect(readSizes(150, sol, 1)).toEqual({ headLag: 50n, maxSpan: 3_000n, finalDepth: 32 }); // clamped to 200 ms
    expect(readSizes(1_000, sol, 1)).toEqual({ headLag: 25n, maxSpan: 1_500n, finalDepth: 16 }); // clamped to 400 ms
  });
});
