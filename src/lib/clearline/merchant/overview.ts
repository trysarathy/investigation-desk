/**
 * v4 Overview (approved mockup 01-overview): the KPI strip and "Received by chain", from stored facts only. Pure.
 *
 * Received by chain sums the stored on-chain transfer FACTS of one entity (never a provider's claim) per network and
 * per local day, in token base units (bigint, never floats). Amounts are shown in token units: Clearline does not
 * assume that 1 USDC or 1 USDT equals 1 USD, so no USD figure is invented here. Tokens with different decimals are
 * summed per (network, decimals) and only then rendered, so 6- and 18-decimal tokens never mix in one bigint.
 * No trend arrows and no comparison to a previous period: the strip states this period's facts (brief: no fake trends).
 */
import { lagWords, type SyncView } from "./sync-view";
import { NETWORK_TIMING } from "../chain-ingest/timing";
import { formatUnits } from "@/lib/chain/abi";
import { localDate } from "./amounts";
import type { CloseCockpit } from "./close-cockpit";
import type { CompletenessInput } from "@/components/ui/completeness";

export interface ChainFact {
  network: string;
  txHash: string;
  logIndex: number;
  amountBaseUnits: string | bigint;
  decimals: number;
  blockTime: string;
  source: string;
}

/** Networks in the mockup's legend order; any other network follows, alphabetically. */
export const CHAIN_ORDER = ["base", "ethereum", "tron", "solana", "arbitrum", "polygon"] as const;
export const CHAIN_LABEL: Record<string, string> = { base: "Base", ethereum: "Ethereum", tron: "Tron", solana: "Solana", arbitrum: "Arbitrum", polygon: "Polygon", bsc: "BNB Chain", optimism: "Optimism" };
export const chainLabel = (n: string) => CHAIN_LABEL[n] ?? n;

export interface ChainSeries { network: string; label: string; transfers: number; total: string; byDay: Record<string, string> }
export interface ReceivedByChain { month: string; days: string[]; series: ChainSeries[]; transfers: number }

/**
 * One fact per (network, tx hash, log index): a transfer read by the chain client and also listed as a recorded
 * fixture is one transfer. Provider claims (`provider_export`) are not chain facts and are left out.
 */
export function chainFactsOnce<F extends ChainFact>(facts: readonly F[]): F[] {
  const seen = new Map<string, F>();
  for (const f of facts) {
    if (f.source === "provider_export") continue;
    const k = `${f.network}|${f.txHash.toLowerCase()}|${f.logIndex}`;
    const had = seen.get(k);
    if (!had || (f.source === "chain_client" && had.source !== "chain_client")) seen.set(k, f);
  }
  return [...seen.values()];
}

const daysOf = (month: string): string[] => {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
};

/** Per network and local day of the entity, the token amount received in `month` (YYYY-MM). */
export function receivedByChain(facts: readonly ChainFact[], month: string, utcOffsetMinutes: number): ReceivedByChain {
  const days = daysOf(month);
  // network → decimals → day → sum (base units)
  const sums = new Map<string, Map<number, Map<string, bigint>>>();
  const counts = new Map<string, number>();
  let transfers = 0;
  for (const f of chainFactsOnce(facts)) {
    const day = localDate(f.blockTime, utcOffsetMinutes);
    if (!day.startsWith(`${month}-`)) continue;
    const byDec = sums.get(f.network) ?? new Map<number, Map<string, bigint>>();
    const byDay = byDec.get(f.decimals) ?? new Map<string, bigint>();
    byDay.set(day, (byDay.get(day) ?? 0n) + BigInt(f.amountBaseUnits));
    byDec.set(f.decimals, byDay);
    sums.set(f.network, byDec);
    counts.set(f.network, (counts.get(f.network) ?? 0) + 1);
    transfers += 1;
  }
  const rank = (n: string) => { const i = (CHAIN_ORDER as readonly string[]).indexOf(n); return i < 0 ? CHAIN_ORDER.length : i; };
  const series = [...sums.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((network): ChainSeries => {
    const byDec = sums.get(network)!;
    // render with the largest decimals present so every token's amount is exact in one decimal string
    const dec = Math.max(...byDec.keys());
    const scaled = (d: number, v: bigint) => v * 10n ** BigInt(dec - d);
    const byDay: Record<string, string> = {};
    let total = 0n;
    for (const day of days) {
      let v = 0n;
      for (const [d, m] of byDec) v += scaled(d, m.get(day) ?? 0n);
      if (v > 0n) byDay[day] = trimUnits(formatUnits(v, dec));
      total += v;
    }
    return { network, label: chainLabel(network), transfers: counts.get(network) ?? 0, total: trimUnits(formatUnits(total, dec)), byDay };
  });
  return { month, days, series, transfers };
}

/** "1234.500000" → "1234.50" (at least two decimals, trailing zeros beyond them dropped; never rounded). */
export function trimUnits(s: string): string {
  if (!s.includes(".")) return `${s}.00`;
  const [i, f] = s.split(".");
  const t = f.replace(/0+$/, "");
  return `${i}.${t.length >= 2 ? t : t.padEnd(2, "0")}`;
}

export interface Kpi { key: string; label: string; value: string; sub: string; href: string | null }

/** The five cells of the KPI strip. Every number is a count or a stored amount for this entity and month. */
export function overviewKpis(i: {
  cockpit: Pick<CloseCockpit, "completeness" | "autoMatch" | "exceptionsByType">;
  received: ReceivedByChain;
  currency: string;
  month: string;
  entityId: string;
  postingEnabled: boolean;
  /** The entity's functional-currency amount, with its currency ("SGD 324.00"). */
  formatMinor: (minor: string) => string;
  /** B233: the open and missing-data invoices (amount, issue date) and the page's "now", for value and oldest age. */
  unreconciled?: { invoices: readonly UnreconciledInvoice[]; nowMs: number };
}): Kpi[] {
  const q = `entity=${encodeURIComponent(i.entityId)}&month=${i.month}`;
  const openCount = i.cockpit.exceptionsByType.reduce((a, g) => a + g.count, 0);
  const openValue = i.cockpit.exceptionsByType.reduce((a, g) => a + BigInt(g.valueMinor), 0n);
  const unknown = i.cockpit.exceptionsByType.reduce((a, g) => a + g.valueUnknown, 0);
  const c = i.cockpit.completeness;
  const unreconciled = c.open + c.missingData;
  const chains = i.received.series.length;
  return [
    { key: "received", label: "Received on chain", value: i.received.transfers.toLocaleString("en-US"), sub: `transfers on ${chains} ${chains === 1 ? "chain" : "chains"} · token amounts below`, href: "/control/merchant/payments" },
    { key: "matched", label: "Matched by the system", value: i.cockpit.autoMatch.percent, sub: `${i.cockpit.autoMatch.matched.toLocaleString("en-US")} of ${i.cockpit.autoMatch.n.toLocaleString("en-US")} invoices`, href: `/control/merchant/month-end?${q}` },
    { key: "exceptions", label: "Open exceptions", value: openCount.toLocaleString("en-US"), sub: `${i.formatMinor(openValue.toString())} to explain${unknown ? ` · ${unknown} without a known value` : ""}`, href: "/control/merchant/exceptions" },
    { key: "unreconciled", label: "Unreconciled invoices", value: unreconciled.toLocaleString("en-US"), sub: i.unreconciled ? unreconciledWords(unreconciledSummary(i.unreconciled.invoices, i.unreconciled.nowMs), i.formatMinor) : `${c.open} open · ${c.missingData} missing data`, href: `/control/merchant/month-end?${q}` },
    { key: "accounting", label: "Xero", value: i.postingEnabled ? "Posting on" : "Preview only", sub: i.postingEnabled ? "posts only after an Approver approves" : "nothing is written until posting is signed off", href: "/control/merchant/accounting" },
  ];
}

export interface UnreconciledInvoice { invoiceMinor: string | null; issuedAt: string }
export interface UnreconciledSummary { count: number; valueMinor: string; withoutValue: number; oldestDays: number | null }

/**
 * B233 (mockup 01 "Unreconciled invoices 27 · 61,905.00 USD · oldest 9 days"): the summed invoice amounts (exact
 * integers, minor units) of the month's open and missing-data invoices, how many have no amount in the entity's currency
 * (a token price waiting for a rate, never guessed), and the age in whole days of the oldest one from its issue date.
 */
export function unreconciledSummary(invoices: readonly UnreconciledInvoice[], nowMs: number): UnreconciledSummary {
  let value = 0n, withoutValue = 0, oldest: number | null = null;
  for (const x of invoices) {
    if (x.invoiceMinor === null) withoutValue++; else value += BigInt(x.invoiceMinor);
    const t = Date.parse(x.issuedAt);
    if (Number.isFinite(t) && (oldest === null || t < oldest)) oldest = t;
  }
  return { count: invoices.length, valueMinor: value.toString(), withoutValue, oldestDays: oldest === null ? null : Math.max(0, Math.floor((nowMs - oldest) / 86_400_000)) };
}

/** "SGD 61,905.00 invoiced · oldest 9 days" (· "N without a known value"); nothing open says so. */
export function unreconciledWords(u: UnreconciledSummary, formatMinor: (minor: string) => string): string {
  if (!u.count) return "nothing left to reconcile";
  const parts = [u.withoutValue === u.count ? "no known value" : `${formatMinor(u.valueMinor)} invoiced`];
  if (u.oldestDays !== null) parts.push(`oldest ${u.oldestDays.toLocaleString("en-US")} ${u.oldestDays === 1 ? "day" : "days"}`);
  if (u.withoutValue && u.withoutValue < u.count) parts.push(`${u.withoutValue} without a known value`);
  return parts.join(" · ");
}

export type MatchedSegmentKey = "system" | "person" | "missing" | "open";
export interface MatchedSegment { key: MatchedSegmentKey; label: string; count: number; /** share of the month's invoices, in hundredths of a percent */ basisPoints: number }

/**
 * B232 (mockup 01 "Matched 92.4%" with a thin bar under it: blue, then amber, then red): the month's invoices as four
 * segments in order: matched by the system (blue), approved by a person (lighter blue), missing data (amber: waiting
 * for chain data, nothing to resolve yet) and open (red: a difference to resolve). Widths are whole hundredths of a
 * percent computed with integers; the last non-empty segment takes the rounding remainder so they add up to 100%.
 * Empty segments are left out; no invoices gives no segments (the page then draws no bar).
 */
export function matchedBar(c: CompletenessInput): MatchedSegment[] {
  const parts: Array<[MatchedSegmentKey, string, number]> = [
    ["system", "matched by the system", c.matchedBySystem], ["person", "approved by a person", c.approvedByPerson],
    ["missing", "missing data", c.missingData], ["open", "open", c.open],
  ];
  const n = parts.reduce((a, [, , k]) => a + k, 0);
  const shown = parts.filter(([, , k]) => k > 0);
  if (!n) return [];
  let used = 0;
  return shown.map(([key, label, count], i) => {
    const bp = i === shown.length - 1 ? 10000 - used : Math.floor((count * 10000) / n);
    used += bp;
    return { key, label, count, basisPoints: bp };
  });
}

/** The bar's tooltip and the words a screen reader would otherwise miss (the bar itself is decoration). */
export const matchedBarWords = (segs: MatchedSegment[]) => segs.map((x) => `${x.count.toLocaleString("en-US")} ${x.label}`).join(" · ");

/** How each network's reader decides finality (src/lib/clearline/merchant/chain/finality.ts), in plain words. */
const FINALITY_WORDS: Record<string, string> = {
  ethereum: "finalized checkpoint",
  tron: "solidified block",
  base: "finalized tag",
  arbitrum: "finalized tag",
  polygon: "finalized tag",
};
const READER_KIND: Record<string, string> = { tron: "Onchain · TRC-20 (TronGrid)", solana: "Onchain · SPL transfers" };
const SEEDED = new Set(["recorded_fixture", "seed_fictional"]);

/** `to`: an opaque key of the receiving address (its blind index where sealed), only to count distinct deposit addresses. */
export interface ConnectorFact { network: string; block: number; source: string; blockTime: string; readAt: string | null; to?: string | null }
export interface ConnectorRow { key: string; source: string; type: string; wallets: number | null;
  /** B203: with no listed wallet on the chain, how many distinct addresses its transfers arrived on (the Wallets > Deposit addresses tab); null otherwise. */
  deposits: number | null; lastBlock: string; /** How far behind the network's newest block; "–" when the chain is only read at a reconciliation. */ lag: string; depth: string; events: number | null; status: string; tone: "ok" | "warn" | "neutral" }

/** B203: the Connectors "Wallets" cell for a chain with no listed wallet, linking the Wallets > Deposit addresses tab. */
export const depositWords = (n: number) => `${n.toLocaleString("en-US")} deposit address${n === 1 ? "" : "es"}`;

/**
 * The Overview's Connectors table: one row per chain that has stored facts or listed wallets, then the provider and
 * bank files. Only what is stored is shown: the last block read, the depth policy, this month's events and when the
 * chain was last read. A chain whose facts are all recorded or fictional says so instead of claiming a live sync.
 */
export function connectorRows(i: {
  facts: readonly ConnectorFact[];
  walletNetworks: readonly string[];
  depth: Readonly<Record<string, number>>;
  month: string;
  utcOffsetMinutes: number;
  provider: { at: string } | null;
  bank: { at: string } | null;
  /** The continuous reader's state, per network it follows (sync-view.ts). It speaks for the chain when there is one. */
  sync?: Readonly<Record<string, SyncView>>;
  /** A sample company: its transfers are fictional, so no row may say a chain was read. */
  fictional?: boolean;
  /** B245: the entity's stored custodian and exchange movements (B239), only their kind and times. */
  offchain?: readonly OffchainFact[];
}): ConnectorRow[] {
  const nets = new Set([...i.facts.filter((f) => f.source !== "provider_export").map((f) => f.network), ...i.walletNetworks]);
  const rank = (n: string) => { const k = (CHAIN_ORDER as readonly string[]).indexOf(n); return k < 0 ? CHAIN_ORDER.length : k; };
  const rows = [...nets].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((network): ConnectorRow => {
    const fs = i.facts.filter((f) => f.network === network && f.source !== "provider_export");
    const sync = i.sync?.[network];
    const last = sync ? sync.lastBlock ?? -1 : fs.reduce((a, f) => Math.max(a, f.block), -1);
    const readAt = fs.map((f) => f.readAt).filter((x): x is string => !!x).sort().at(-1) ?? null;
    const seededOnly = fs.length > 0 && fs.every((f) => SEEDED.has(f.source));
    const d = i.depth[network];
    // B111: where the continuous reader follows a chain with a time rule (B109), its real wait is that time, never fewer
    // blocks than the stored floor; a block count alone would be wrong when the chain changes speed
    const timed = sync ? (NETWORK_TIMING as Record<string, { finalAfterMs: number } | undefined>)[network] : undefined;
    const floor = d ? `${d.toLocaleString("en-US")} blocks` : null;
    const depth = timed
      ? [FINALITY_WORDS[network], `${Math.round(timed.finalAfterMs / 60_000)} min${floor ? ` (at least ${floor})` : ""}`].filter(Boolean).join(" + ")
      : [FINALITY_WORDS[network], floor].filter(Boolean).join(" + ") || "–";
    return {
      key: network, source: chainLabel(network), type: READER_KIND[network] ?? "Onchain · ERC-20 logs",
      // no listed wallet on a chain with transfers means they came to per-invoice deposit addresses: "–", not "0"
      wallets: i.walletNetworks.filter((n) => n === network).length || null,
      deposits: i.walletNetworks.includes(network) ? null : new Set(fs.map((f) => f.to).filter((x): x is string => !!x)).size || null,
      lastBlock: last >= 0 ? (network === "solana" ? `slot ${last.toLocaleString("en-US")}` : last.toLocaleString("en-US")) : "–",
      lag: lagWords(sync?.lag),
      depth,
      events: fs.filter((f) => localDate(f.blockTime, i.utcOffsetMinutes).startsWith(`${i.month}-`)).length,
      status: i.fictional && fs.length > 0 ? "Sample data" : sync ? sync.status : fs.length === 0 ? "No transfers read yet" : seededOnly ? "Recorded data (not a live read)" : readAt ? `Read ${readAt.slice(0, 16).replace("T", " ")} UTC` : "Read",
      tone: i.fictional ? "neutral" : sync ? sync.tone : fs.length > 0 && !seededOnly ? "ok" : "neutral",
    };
  });
  const file = (key: string, source: string, type: string, f: { at: string } | null): ConnectorRow => ({
    key, source, type, wallets: null, deposits: null, lastBlock: f ? f.at.slice(0, 10) : "–", lag: "–", depth: "–", events: null,
    status: f ? `Newest ${f.at.slice(0, 10)}` : "No file yet", tone: f ? "ok" : "neutral",
  });
  // B245: a custodian or exchange file gets its row only once one is stored (most companies have none); its date is the
  // newest upload, its events the movements of the month in the entity's own local month, as for a chain
  const off = (["custodian", "exchange"] as const).flatMap((kind): ConnectorRow[] => {
    const fs = (i.offchain ?? []).filter((f) => f.kind === kind);
    if (!fs.length) return [];
    const at = fs.map((f) => f.importedAt).sort().at(-1)!;
    return [{ ...file(kind, OFFCHAIN_SOURCE[kind], `File · ${kind} movements`, { at }),
      events: fs.filter((f) => localDate(f.occurredAt, i.utcOffsetMinutes).startsWith(`${i.month}-`)).length,
      status: i.fictional ? "Sample data" : `Newest upload ${at.slice(0, 10)}`, tone: i.fictional ? "neutral" : "ok" }];
  });
  return [...rows, ...off, file("provider", "Provider export", "File · payments and settlements", i.provider), file("bank", "Bank statement", "File · statement lines", i.bank)];
}

/** B245: one stored custodian or exchange movement, as the Connectors table counts it. */
export interface OffchainFact { kind: string; occurredAt: string; importedAt: string }
const OFFCHAIN_SOURCE = { custodian: "Custodian file", exchange: "Exchange file" } as const;
