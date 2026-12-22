/**
 * v1/email-access part B: the SAMPLE COMPANY's committed data pack (src/lib/clearline/sample/pack/). It is exactly what
 * scripts/sample/make-sample-pack.ts writes (regenerated here and compared byte for byte), it carries none of the
 * build-gate markers or demo wording, it round-trips its amounts exactly, and it holds the trade sample with exactly
 * the planted discrepancies. Pure: no database, no network.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { makeSamplePack, PACK_DIR, sampleDueOn, SAMPLE_TERMS_DAYS } from "../scripts/sample/make-sample-pack";
import { decodePack, encodePack } from "../src/lib/clearline/sample/pack-codec";
import { SAMPLE_PACK, SAMPLE_PACK_DAY_COUNT, SAMPLE_PACK_ENTITY_IDS, SAMPLE_PACK_TRADE_CASES } from "../src/lib/clearline/sample/pack";
import { SAMPLE_UNITS, SAMPLE_UNITS_TOTAL, sampleProgressLabel } from "../src/lib/clearline/sample/units";
import { SAMPLE_CHAIN_HOST } from "../src/lib/clearline/sample/chain-label";

// @ts-expect-error plain .mjs script without types
const markers = (): Promise<{ MARKERS: Record<string, string> }> => import("../scripts/build/check-chain-recording.mjs");
const committed = () => Object.fromEntries(readdirSync(PACK_DIR).sort().map((f) => [f, readFileSync(path.join(PACK_DIR, f), "utf8")]));

describe("the sample pack", () => {
  it("is exactly what the generator writes (deterministic, regenerated and compared)", () => {
    const a = makeSamplePack();
    expect(Object.keys(a).sort()).toEqual(Object.keys(committed()));
    expect(makeSamplePack()).toEqual(a);
    for (const [f, body] of Object.entries(a)) expect(body, f).toBe(committed()[f]);
  }, 120_000);

  it("contains no build-gate marker, no demo wording and no recorded-chain test label", async () => {
    const { MARKERS } = await markers();
    expect(Object.keys(MARKERS)).toContain("seed");
    for (const [f, body] of Object.entries(committed())) {
      for (const [name, marker] of Object.entries(MARKERS as Record<string, string>)) expect(body.includes(marker), `${f}: ${name}`).toBe(false);
      for (const needle of [" (demo)", "-DEMO-", "Demo bank feed"]) expect(body.includes(needle), `${f}: ${needle}`).toBe(false);
      // the recording format's own tag appears once, in the chain part only (the evidence shows SAMPLE_CHAIN_HOST)
      expect(body.split("Test mode · illustrative data").length - 1, f).toBe(f === "chain.ts" ? 1 : 0);
    }
    expect(SAMPLE_CHAIN_HOST).toBe("Sample chain data (fictional)");
  });

  it("round-trips amounts exactly, and refuses a string that would read back as an amount", () => {
    const v = { a: 123456789012345678901234567890n, b: -5n, s: "plain", n: 1.5, list: [0n, "x"] };
    expect(decodePack(encodePack(v))).toEqual(v);
    expect(() => encodePack({ s: "12n" })).toThrow(/would read back as a number/);
  });

  it("holds 60 days for the two entities, the chain transfers, and the trade cases with exactly the planted findings", async () => {
    const base = decodePack<{ entities: { id: string }[]; days: unknown[]; people: { name: string }[]; trade: { cases: { reference: string; expectedFindings: string[] }[] } }>(await SAMPLE_PACK.base());
    expect(base.entities.map((e) => e.id)).toEqual([...SAMPLE_PACK_ENTITY_IDS]);
    expect(base.days.length).toBe(SAMPLE_PACK_DAY_COUNT);
    expect(SAMPLE_PACK.days.length).toBe(SAMPLE_PACK_DAY_COUNT);
    for (const p of base.people) expect(p.name).toMatch(/\(fictional\)$/);
    expect(base.trade.cases.map((c) => c.reference)).toEqual([...SAMPLE_PACK_TRADE_CASES]);
    const presentations = JSON.parse(readFileSync(path.join(__dirname, "../samples/trade/presentations.json"), "utf8")) as Record<string, { expectedFindings: string[] }>;
    expect(base.trade.cases[0].expectedFindings).toEqual(presentations.planted.expectedFindings);
    expect([...presentations.planted.expectedFindings].sort()).toEqual(["INVOICE_OVER_TOLERANCE", "LATE_SHIPMENT", "PORT_OF_DISCHARGE_MISMATCH"]);
    expect(base.trade.cases[1].expectedFindings).toEqual([]);
    const day12 = decodePack<{ n: number; parts: Record<string, unknown> }>(await SAMPLE_PACK.days[11]());
    expect(day12.n).toBe(12);
    expect(Object.keys(day12.parts)).toEqual([...SAMPLE_PACK_ENTITY_IDS]);
    const chain = decodePack<{ recording: { transfers?: unknown[] } & Record<string, unknown> }>(await SAMPLE_PACK.chain());
    // about 300 transfers, on the four chains the demo is about (and Polygon, which stays switched off)
    const transfers = (chain.recording.transfers ?? []) as { network: string }[];
    expect(transfers.length).toBeGreaterThan(270);
    expect([...new Set(transfers.map((x) => x.network))].sort()).toEqual(["base", "ethereum", "polygon", "solana", "tron"]);
  });
});

describe("the build's steps", () => {
  it("are setup, 60 days × 2 entities, write-offs, assignment, 2 exports and 2 trade cases, named for the screens", () => {
    expect(SAMPLE_UNITS_TOTAL).toBe(1 + 120 + 1 + 1 + 2 + 2);
    expect(SAMPLE_UNITS[0]).toEqual({ kind: "setup" });
    expect(sampleProgressLabel(0)).toBe("Setting up entities and bank accounts");
    expect(sampleProgressLabel(1 + 11 * 2)).toBe("Day 12 of 60");
    expect(sampleProgressLabel(1 + 120)).toBe("Write-offs and approvals");
    expect(sampleProgressLabel(SAMPLE_UNITS_TOTAL - 1)).toBe("Trade cases");
    expect(sampleProgressLabel(SAMPLE_UNITS_TOTAL)).toBe("Ready");
  });
});

describe("due dates in the sample (B129)", () => {
  it("are 30 days after the local issue day", () => {
    expect(SAMPLE_TERMS_DAYS).toBe(30);
    expect(sampleDueOn("2026-10-22T15:30:00.000Z", 480)).toBe("2026-11-21"); // 23:30 on the 22nd in Singapore
    expect(sampleDueOn("2026-10-22T16:30:00.000Z", 480)).toBe("2026-11-22"); // 00:30 on the 23rd in Singapore
    expect(sampleDueOn("2026-10-22T15:59:00.000Z", 0)).toBe("2026-11-21");
    expect(sampleDueOn("2026-02-28T00:00:00.000Z", 0)).toBe("2026-03-30");
  });

  it("every fiat invoice of every day carries one, and some are past due by the window's last day", async () => {
    const dues: string[] = [];
    let last = "";
    for (let d = 1; d <= SAMPLE_PACK_DAY_COUNT; d++) {
      const day = decodePack<{ day: string; parts: Record<string, { invoices?: { orderId: string; dueOn?: string }[] }> }>(await SAMPLE_PACK.days[d - 1]());
      last = day.day;
      for (const p of Object.values(day.parts)) for (const i of p.invoices ?? []) { expect(i.dueOn, i.orderId).toMatch(/^\d{4}-\d{2}-\d{2}$/); dues.push(i.dueOn!); }
    }
    expect(dues.length).toBeGreaterThan(100);
    expect(dues.filter((d) => d < last).length).toBeGreaterThan(0);
    expect(dues.filter((d) => d >= last).length).toBeGreaterThan(0);
  }, 60_000);
});

describe("customers in the sample (B131)", () => {
  it("every invoice of every day names its fictional customer, each marked (sample)", async () => {
    const names = new Set<string>();
    let count = 0;
    for (let d = 1; d <= SAMPLE_PACK_DAY_COUNT; d++) {
      const day = decodePack<{ parts: Record<string, { invoices?: { orderId: string; customer?: string }[] }> }>(await SAMPLE_PACK.days[d - 1]());
      for (const p of Object.values(day.parts)) for (const i of p.invoices ?? []) { expect(i.customer, i.orderId).toMatch(/ \(sample\)$/); names.add(i.customer!); count++; }
    }
    expect(count).toBeGreaterThan(100);
    expect(names.size).toBeGreaterThan(5);
  }, 60_000);
});
