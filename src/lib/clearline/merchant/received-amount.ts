/**
 * v4 M3b (mockup 02-transactions, "Amount" column): what a payment received on chain, in token units, and its USD
 * equivalent ONLY from a recorded rate. Exact: BigInt base units, never floats. A stablecoin is never assumed to be
 * worth 1 USD: without a recorded "<SYMBOL>/USD" rate the USD line says so.
 *
 * The USD rule is the engine's own rule for a token-priced invoice (match.ts fiatValueOf): the latest recorded rate
 * at or before the payment's last transfer, at most TOKEN_PRICE_RATE_MAX_AGE_MS (24 h) earlier; two rates at that
 * instant that disagree → no value (Clearline does not choose).
 */
import { fmtToken, instantMs, parseRate, toFiatMinor } from "./amounts";
import { TOKEN_PRICE_RATE_MAX_AGE_MS as RATE_MAX_AGE_MS } from "./match";
import type { FiatCurrency, FxRate } from "./types";

export interface ReceivedTransfer { symbol: string; amountBaseUnits: string | bigint | number; decimals: number; timestamp: string }

export interface ReceivedLine {
  symbol: string;
  /** Total in base units at `decimals` (transfers of the same symbol with fewer decimals are scaled up exactly). */
  baseUnits: bigint;
  decimals: number;
  /** "2,487.60 USDT" (trailing zeros beyond 2 places trimmed). */
  text: string;
  /** Latest transfer time of this symbol (the instant its USD value is taken at). */
  at: string;
}

export type UsdValue =
  | { status: "rated"; usdMinor: bigint; rate: string; source: string; rateAt: string }
  | { status: "needs_rate"; reason: string };

const big = (x: string | bigint | number): bigint => (typeof x === "bigint" ? x : BigInt(x));

/** The received amount per token symbol, in the order the symbols first appear. */
export function receivedBySymbol(transfers: readonly ReceivedTransfer[]): ReceivedLine[] {
  const by = new Map<string, { units: { v: bigint; d: number }[]; at: number; atIso: string }>();
  for (const t of transfers) {
    const e = by.get(t.symbol) ?? { units: [], at: -Infinity, atIso: t.timestamp };
    e.units.push({ v: big(t.amountBaseUnits), d: t.decimals });
    const ms = instantMs(t.timestamp);
    if (ms > e.at) { e.at = ms; e.atIso = t.timestamp; }
    by.set(t.symbol, e);
  }
  return [...by].map(([symbol, e]) => {
    const decimals = Math.max(...e.units.map((u) => u.d));
    const baseUnits = e.units.reduce((s, u) => s + u.v * 10n ** BigInt(decimals - u.d), 0n);
    return { symbol, baseUnits, decimals, text: fmtToken(baseUnits, decimals, symbol), at: e.atIso };
  });
}

const sameRate = (a: string, b: string): boolean => { const x = parseRate(a), y = parseRate(b); return x.num * y.den === y.num * x.den; };

export type FiatValue =
  | { status: "rated"; minor: bigint; rate: string; source: string; rateAt: string }
  | { status: "needs_rate"; reason: string };

/** The value of one received line in a currency, from a recorded "<SYMBOL>/<CURRENCY>" rate only. */
export function recordedValueOf(line: ReceivedLine, rates: readonly FxRate[], currency: FiatCurrency): FiatValue {
  const pair = `${line.symbol}/${currency}`;
  const at = instantMs(line.at);
  const usable = rates.filter((r) => r.pair === pair && instantMs(r.timestamp) <= at && at - instantMs(r.timestamp) <= RATE_MAX_AGE_MS);
  if (usable.length === 0) return { status: "needs_rate", reason: `No ${pair} rate is recorded in the 24 hours up to this payment, so no ${currency} value is shown.` };
  const latest = Math.max(...usable.map((r) => instantMs(r.timestamp)));
  const tied = usable.filter((r) => instantMs(r.timestamp) === latest);
  if (tied.some((r) => !sameRate(r.rate, tied[0].rate))) return { status: "needs_rate", reason: `Two recorded ${pair} rates at the same time disagree; Clearline does not choose.` };
  const r = [...tied].sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))[0];
  return { status: "rated", minor: toFiatMinor(line.baseUnits, line.decimals, r.rate, currency), rate: r.rate, source: r.source, rateAt: r.timestamp };
}

/** The USD value of one received line, from a recorded "<SYMBOL>/USD" rate only. */
export function usdValueOf(line: ReceivedLine, rates: readonly FxRate[]): UsdValue {
  const v = recordedValueOf(line, rates, "USD");
  return v.status === "rated" ? { status: "rated", usdMinor: v.minor, rate: v.rate, source: v.source, rateAt: v.rateAt } : v;
}
