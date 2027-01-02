/** v4 M1: what the screens say about the continuous chain reader. Fictional data; pure. */
import { describe, expect, it } from "vitest";
import { connectorRows } from "@/lib/clearline/merchant/overview";
import { STALE_MS, lagWords, networkSync, syncChipWords, syncView, topBarSync, type SyncRecord } from "@/lib/clearline/merchant/sync-view";
import { walletViews } from "@/lib/clearline/merchant/wallets-view";

const NOW = Date.parse("2027-01-05T10:00:00Z"), MIN = 60_000;
const rec = (cursor: bigint | null, o: { head?: bigint; at?: number; nextAt?: number; error?: string | null; id?: string; network?: string } = {}): SyncRecord => ({
  walletId: o.id ?? "w1", network: o.network ?? "base", position: cursor === null ? null : { startBlock: 1_000n, cursorBlock: cursor, headBlock: o.head ?? 2_000n },
  tried: { at: o.at ?? NOW - 20_000, nextAt: o.nextAt ?? NOW + 30_000, error: o.error ?? null },
});

describe("one wallet", () => {
  it("is synced only near the newest block, and shows how far it is from it", () => {
    expect(syncView(rec(1_975n), NOW)).toEqual({ lastBlock: 1_975, lag: 25, status: "Synced", tone: "ok" });
    // Base: the reader stays 10 s behind, 50 blocks at 200 ms (B109); up to twice that is still synced
    expect(syncView(rec(1_900n), NOW).status).toBe("Synced");
    expect(syncView(rec(1_899n), NOW)).toMatchObject({ lag: 101, tone: "neutral", status: "Catching up · 89%" });
    // a network without a time rule keeps 50 blocks
    expect(syncView(rec(1_950n, { network: "bitcoin" }), NOW).status).toBe("Synced");
    expect(syncView(rec(1_949n, { network: "bitcoin" }), NOW)).toMatchObject({ lag: 51, tone: "neutral", status: "Catching up · 94%" });
    // Solana (B174): 200 ms slots like Base, so up to 100 slots behind is still synced
    expect(syncView(rec(1_900n, { network: "solana" }), NOW).status).toBe("Synced");
    expect(syncView(rec(1_899n, { network: "solana" }), NOW)).toMatchObject({ lag: 101, tone: "neutral" });
  });
  it("never rounds a backfill up to done, and copes with a start that has read nothing", () => {
    expect(syncView(rec(1_999n, { head: 1_000_000n }), NOW).status).toBe("Catching up · 0%");
    expect(syncView(rec(999n), NOW)).toMatchObject({ lastBlock: null, status: "Catching up · 0%" });
    expect(syncView(rec(null), NOW)).toEqual({ lastBlock: null, lag: null, status: "Catching up", tone: "neutral" });
    expect(syncView({ ...rec(null), tried: null }, NOW).status).toBe("Waiting for its first read");
  });
  it("a source that is behind us is no negative lag", () => { expect(syncView(rec(1_990n, { head: 1_980n }), NOW)).toMatchObject({ lag: 0, status: "Synced" }); });
  it("says what went wrong and when it tries again, with the last block it has", () => {
    expect(syncView(rec(1_975n, { error: "rate_limited", nextAt: NOW + 4 * MIN }), NOW)).toEqual({ lastBlock: 1_975, lag: 25, status: "Rate-limited · retrying at 10:04 UTC", tone: "warn" });
    expect(syncView(rec(1_975n, { error: "timed_out", nextAt: NOW - 1 }), NOW).status).toBe("Source too slow · retrying now");
    expect(syncView(rec(1_975n, { error: "something_new" }), NOW).status).toMatch(/^Read failed/);
    expect(syncView(rec(1_975n, { error: "too_many_reads", nextAt: NOW - 1 }), NOW).status).toBe("Too busy to read safely · retrying now"); // B174
  });
  it("a reader that has stopped is not synced, but a planned wait is not a stop", () => {
    const old = NOW - STALE_MS - 2 * MIN;
    expect(syncView(rec(1_975n, { at: old, nextAt: old + MIN }), NOW)).toMatchObject({ status: "Not read since 2027-01-05 09:43 UTC", tone: "warn" });
    expect(syncView(rec(1_975n, { at: NOW - 50 * MIN, nextAt: NOW + 10 * MIN, error: "source_unavailable" }), NOW).status).toBe("Source unavailable · retrying at 10:10 UTC");
  });
});

describe("a network with several wallets", () => {
  it("is only as good as its worst wallet", () => {
    const v = networkSync([rec(1_975n, { id: "a" }), rec(1_500n, { id: "b" }), rec(1_970n, { id: "c", error: "rate_limited", nextAt: NOW + MIN })], NOW);
    expect(v).toEqual({ base: { status: "Rate-limited · retrying at 10:01 UTC", tone: "warn", lastBlock: 1_500, lag: 500 } });
    expect(networkSync([rec(1_975n, { id: "a" }), rec(null, { id: "b" })], NOW).base).toMatchObject({ lastBlock: null, lag: null, tone: "neutral" });
  });
});

describe("on the screens", () => {
  const rows = (sync?: Record<string, ReturnType<typeof syncView>>) => connectorRows({ facts: [], walletNetworks: ["base", "ethereum"], depth: {}, month: "2027-01", utcOffsetMinutes: 0, provider: null, bank: null, sync });
  it("the connector shows the reader's block, lag and status; other chains are unchanged", () => {
    const [base, eth] = rows({ base: syncView(rec(1_975n), NOW) });
    expect(base).toMatchObject({ key: "base", lastBlock: "1,975", lag: "25 blocks", status: "Synced", tone: "ok" });
    expect(eth).toMatchObject({ key: "ethereum", lastBlock: "–", lag: "–", status: "No transfers read yet" });
    expect(rows().every((r) => r.lag === "–" && !/synced/i.test(r.status))).toBe(true);
  });
  it("a chain the reader follows by time says its real wait, never fewer blocks than the floor (B111)", () => {
    const at = (sync?: Record<string, ReturnType<typeof syncView>>) => connectorRows({ facts: [], walletNetworks: ["base", "ethereum"], depth: { base: 64, ethereum: 12 }, month: "2027-01", utcOffsetMinutes: 0, provider: null, bank: null, sync });
    const [base, eth] = at({ base: syncView(rec(1_975n), NOW), ethereum: syncView(rec(1_975n, { network: "ethereum" }), NOW) });
    expect(base.depth).toBe("finalized tag + 20 min (at least 64 blocks)");
    expect(eth.depth).toBe("finalized checkpoint + 13 min (at least 12 blocks)"); // B118: two epochs, 64 blocks
    expect(at()[0].depth).toBe("finalized tag + 64 blocks"); // not followed by the reader: the run's rule
  });
  it("so does the wallet it belongs to, and only that one", () => {
    const w = (id: string) => ({ id, entityId: "E", network: "base", address: `0x${id.repeat(20)}`, label: id, status: "active" });
    const v = walletViews({ wallets: [w("aa"), w("bb")], facts: [], tokens: [], now: NOW, sync: new Map([["aa", syncView(rec(1_975n), NOW)]]) });
    expect(v.listed.map((r) => [r.lastBlock, r.lag, r.status])).toEqual([[1_975, 25, "Synced"], [null, null, "No transfers read yet"]]);
  });
  it("counts blocks in words", () => { expect([0, 1, 2_500, null].map(lagWords)).toEqual(["0 blocks", "1 block", "2,500 blocks", "–"]); });
});

describe("the top bar line (B110)", () => {
  it("says nothing of its own before the reader has tried a wallet", () => { expect(topBarSync([], NOW)).toBeNull(); });
  it("says all wallets are synced, with the newest try", () => {
    expect(topBarSync([rec(1_990n, { at: NOW - 20_000 }), rec(1_997n, { id: "w2", network: "ethereum", at: NOW - 3 * MIN })], NOW)).toEqual({ text: "All wallets synced · just now", tone: "ok" });
    expect(topBarSync([rec(1_990n, { at: NOW - 2 * MIN - 5_000 })], NOW)).toEqual({ text: "All wallets synced · 2 min ago", tone: "ok" });
  });
  it("never says synced while one wallet is still catching up", () => {
    expect(topBarSync([rec(1_990n), rec(1_200n, { id: "w2" })], NOW)).toEqual({ text: "Wallets catching up", tone: "neutral" });
    expect(topBarSync([rec(1_990n), { ...rec(null, { id: "w2" }), tried: null }], NOW)?.tone).toBe("neutral");
  });
  it("counts chains, not wallets, that need attention, and that wins over catching up", () => {
    const bad = [rec(1_990n, { error: "rate_limited" }), rec(1_990n, { id: "w2", error: "timed_out" }), rec(1_200n, { id: "w3", network: "ethereum" })];
    expect(topBarSync(bad, NOW)).toEqual({ text: "1 chain needs attention", tone: "warn" });
    expect(topBarSync([...bad, rec(1_990n, { id: "w4", network: "ethereum", at: NOW - STALE_MS - MIN, nextAt: NOW - STALE_MS - MIN })], NOW)).toEqual({ text: "2 chains need attention", tone: "warn" });
  });
});

describe("syncChipWords (B406, mockup 06 Sync chip)", () => {
  it("keeps one short word on the chip and the rest for the title, never losing a word", () => {
    const all = ["Synced", "Read 2026-12-19 20:01 UTC", "Rate-limited · retrying at 10:02 UTC", "Source too slow · retrying now", "Catching up · 45%", "Not read since 2026-12-19 20:01 UTC", "Recorded, not live", "No transfers read yet", "Read"];
    for (const st of all) { const w = syncChipWords(st); expect(w.short + w.rest).toBe(st); expect(w.short.length).toBeGreaterThan(0); }
    expect(syncChipWords("Read 2026-12-19 20:01 UTC")).toEqual({ short: "Read", rest: " 2026-12-19 20:01 UTC" });
    expect(syncChipWords("Rate-limited · retrying at 10:02 UTC").short).toBe("Rate-limited");
    expect(syncChipWords("Synced")).toEqual({ short: "Synced", rest: "" });
    // the progress and a stale warning's time stay on the chip: they are what the reader needs to act on
    expect(syncChipWords("Catching up · 45%").rest).toBe("");
    expect(syncChipWords("Not read since 2026-12-19 20:01 UTC").rest).toBe("");
  });
  it("B415 (mockup 01 Connectors): a file's date leaves the chip, its words stay", () => {
    for (const st of ["Newest 2026-12-08", "Newest upload 2026-11-25", "No file yet", "Sample data"]) { const w = syncChipWords(st); expect(w.short + w.rest).toBe(st); }
    expect(syncChipWords("Newest 2026-12-08")).toEqual({ short: "Newest", rest: " 2026-12-08" });
    expect(syncChipWords("Newest upload 2026-11-25")).toEqual({ short: "Newest upload", rest: " 2026-11-25" });
    expect(syncChipWords("No file yet")).toEqual({ short: "No file yet", rest: "" });
  });
});
