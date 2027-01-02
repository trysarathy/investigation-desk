/**
 * v4 M1 (mockups 01-overview and 06-wallets; founder brief §10): how the continuous chain reader is doing, in plain
 * words. Pure: stored position and last try in, no clock. "Synced" is said only when the reader is at the newest block
 * it reads (it stays a few blocks behind the newest one on purpose) and has tried in the last minutes.
 */
import { NETWORK_TIMING, type NetworkTiming, readSizes } from "../chain-ingest/timing";

export interface SyncRecord {
  walletId: string; network: string;
  /** null until the first read is saved. */
  position: { startBlock: bigint; cursorBlock: bigint; headBlock: bigint } | null;
  tried: { at: number; nextAt: number; error: string | null } | null;
}
export interface SyncView { lastBlock: number | null; /** Blocks between the network's newest and the last one read. */ lag: number | null; status: string; tone: "ok" | "warn" | "neutral" }

/** Networks without a time rule: the reader's old 25-block distance, twice. */
export const SYNCED_WITHIN_BLOCKS = 50;
/**
 * The reader keeps 10 seconds from the newest block (B109); up to twice that many blocks, at the network's fastest
 * documented speed, is still "Synced" (Base: 100 blocks).
 */
export function syncedWithinBlocks(network: string): number {
  const t = (NETWORK_TIMING as Record<string, NetworkTiming | undefined>)[network];
  return t ? Number(2n * readSizes(t.fastestMs, t, 1).headLag) : SYNCED_WITHIN_BLOCKS;
}
/** Passes run every minute; after this long without a try the reader itself has stopped. */
export const STALE_MS = 15 * 60_000;

const ERROR_WORDS: Record<string, string> = {
  rate_limited: "Rate-limited", timed_out: "Source too slow", wrong_chain: "Source is on another network", chain_moving: "Chain is changing", source_unavailable: "Source unavailable", internal_error: "Read failed", too_many_reads: "Too busy to read safely",
};
const clock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)} UTC`;

export function syncView(r: SyncRecord, now: number): SyncView {
  const p = r.position;
  const behind = p ? (p.headBlock > p.cursorBlock ? p.headBlock - p.cursorBlock : 0n) : null;
  const at = { lastBlock: p && p.cursorBlock >= p.startBlock ? Number(p.cursorBlock) : null, lag: behind === null ? null : Number(behind) };
  if (!r.tried) return { ...at, status: "Waiting for its first read", tone: "neutral" };
  // a planned wait after an error can be an hour, so staleness counts from the later of the two
  if (now - Math.max(r.tried.at, r.tried.nextAt) > STALE_MS) return { ...at, status: `Not read since ${new Date(r.tried.at).toISOString().slice(0, 16).replace("T", " ")} UTC`, tone: "warn" };
  if (r.tried.error) return { ...at, status: `${ERROR_WORDS[r.tried.error] ?? "Read failed"} · retrying ${r.tried.nextAt > now ? `at ${clock(r.tried.nextAt)}` : "now"}`, tone: "warn" };
  if (!p || behind! > BigInt(syncedWithinBlocks(r.network))) {
    const all = p ? p.headBlock - p.startBlock + 1n : 0n;
    return { ...at, status: p && all > 0n ? `Catching up · ${((p.cursorBlock - p.startBlock + 1n) * 100n) / all}%` : "Catching up", tone: "neutral" };
  }
  return { ...at, status: "Synced", tone: "ok" };
}

const WORST = { warn: 0, neutral: 1, ok: 2 };
/** One line per network: the wallet that is worst off speaks for it, and the block is the one every wallet has reached. */
export function networkSync(records: readonly SyncRecord[], now: number): Record<string, SyncView> {
  const out: Record<string, SyncView> = {};
  for (const r of records) {
    const v = syncView(r, now), had = out[r.network];
    if (!had) { out[r.network] = v; continue; }
    const worse = WORST[v.tone] < WORST[had.tone] || (v.tone === had.tone && (v.lag ?? Infinity) > (had.lag ?? Infinity)) ? v : had;
    const least = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.min(a, b));
    const most = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.max(a, b));
    out[r.network] = { status: worse.status, tone: worse.tone, lastBlock: least(v.lastBlock, had.lastBlock), lag: most(v.lag, had.lag) };
  }
  return out;
}

export const lagWords = (lag: number | null | undefined) => (lag === null || lag === undefined ? "–" : `${lag.toLocaleString("en-US")} ${lag === 1 ? "block" : "blocks"}`);

export interface TopBarSync { text: string; tone: SyncView["tone"] }
/**
 * v4 M3a (mockup 01-overview, top bar "All connectors synced · 1 min ago"): one line for the whole workspace, from the
 * continuous chain reader's own records (B110). It names wallets, not "connectors": the accounting system is not read
 * continuously, so saying every connector is synced would not be true. null when the reader has never tried a wallet
 * of this workspace (the top bar then keeps "Data as of").
 */
export function topBarSync(records: readonly SyncRecord[], now: number): TopBarSync | null {
  if (!records.length) return null;
  const views = Object.values(networkSync(records, now));
  const warn = views.filter((v) => v.tone === "warn").length;
  if (warn) return { text: `${warn} ${warn === 1 ? "chain needs" : "chains need"} attention`, tone: "warn" };
  if (views.some((v) => v.tone === "neutral")) return { text: "Wallets catching up", tone: "neutral" };
  const last = Math.max(...records.map((r) => r.tried?.at ?? 0));
  const mins = Math.max(0, Math.floor((now - last) / 60_000));
  return { text: `All wallets synced · ${mins === 0 ? "just now" : `${mins} min ago`}`, tone: "ok" };
}

/**
 * B406 (mockup 06-wallets-dark, Sync column): the chip shows one short word with a dot; the rest of the status (the
 * time of a read, a file's date (B415, mockup 01 Connectors), when a retry is due) stays in its title and for screen readers, so `short + rest` is always the
 * whole status. Pure.
 */
export function syncChipWords(status: string): { short: string; rest: string } {
  const read = /^Read (?=\d)/.exec(status);
  if (read) return { short: "Read", rest: status.slice(4) };
  // B415 (mockup 01 Connectors): a file's date is already in "Last block / file", so the chip keeps only its words
  const file = /^(Newest(?: upload)?)(?= \d{4}-\d{2}-\d{2})/.exec(status);
  if (file) return { short: file[1], rest: status.slice(file[1].length) };
  const retry = status.indexOf(" · retrying");
  if (retry > 0) return { short: status.slice(0, retry), rest: status.slice(retry) };
  return { short: status, rest: "" };
}
