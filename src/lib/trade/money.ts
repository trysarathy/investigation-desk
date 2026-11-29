/**
 * Trade finance money: exact decimals as bigint minor units (never floating point). A trade amount is entered or read
 * as a decimal string ("100000.00", or "100000,00" in a SWIFT field) and kept as minor units of its currency.
 */

/** ISO 4217 minor-unit exponents for the currencies a documentary credit is commonly issued in. */
export const TRADE_CURRENCY_DECIMALS: Readonly<Record<string, number>> = Object.freeze({
  USD: 2, EUR: 2, GBP: 2, SGD: 2, AUD: 2, NZD: 2, HKD: 2, CNY: 2, CHF: 2, CAD: 2, AED: 2, INR: 2, MYR: 2, THB: 2,
  IDR: 2, PHP: 2, VND: 0, KRW: 0, JPY: 0, BHD: 3, KWD: 3, OMR: 3,
});

export const isTradeCurrency = (c: string): boolean => Object.prototype.hasOwnProperty.call(TRADE_CURRENCY_DECIMALS, c);

export function tradePrecision(currency: string): number {
  const c = currency.trim().toUpperCase();
  if (!isTradeCurrency(c)) throw new TradeMoneyError(`The currency "${currency}" is not supported for trade cases.`);
  return TRADE_CURRENCY_DECIMALS[c];
}

export class TradeMoneyError extends Error {}

/**
 * "100000.00", "100,000.00" (grouping commas only with a point decimal) or "100000,00" (SWIFT: comma decimal, no
 * grouping) → minor units. Refuses more decimals than the currency has (nothing is rounded) and anything else.
 */
export function parseTradeAmount(text: string, currency: string, opts: { swift?: boolean } = {}): bigint {
  const p = tradePrecision(currency);
  let s = String(text ?? "").trim().replace(/\s+/g, "");
  if (!s) throw new TradeMoneyError("The amount is empty.");
  if (opts.swift) {
    if (!/^\d{1,15}(,\d*)?$/.test(s)) throw new TradeMoneyError(`"${text}" is not a SWIFT amount (digits with a comma decimal).`);
    s = s.replace(",", ".");
  } else {
    if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, "");
    if (!/^\d{1,15}(\.\d*)?$/.test(s)) throw new TradeMoneyError(`"${text}" is not an amount (digits with an optional point decimal).`);
  }
  const [whole, frac = ""] = s.split(".");
  const trimmed = frac.replace(/0+$/, "");
  if (trimmed.length > p) throw new TradeMoneyError(`"${text}" has more decimals than ${currency.toUpperCase()} allows (${p}); nothing is rounded.`);
  return BigInt(whole) * 10n ** BigInt(p) + BigInt((trimmed.padEnd(p, "0") || "0"));
}

/** Minor units → plain decimal string ("100000.00"). */
export function formatTradeMinor(minor: bigint, currency: string): string {
  const p = tradePrecision(currency);
  const neg = minor < 0n;
  const digits = (neg ? -minor : minor).toString().padStart(p + 1, "0");
  const whole = digits.slice(0, digits.length - p);
  return `${neg ? "-" : ""}${whole}${p > 0 ? "." + digits.slice(digits.length - p) : ""}`;
}

/** Grouped for reading ("100,000.00 USD"). */
export function displayTradeAmount(minor: bigint, currency: string): string {
  const [w, f] = formatTradeMinor(minor, currency).split(".");
  const neg = w.startsWith("-");
  const g = (neg ? w.slice(1) : w).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${g}${f !== undefined ? "." + f : ""} ${currency.toUpperCase()}`;
}

/**
 * The L/C amount window with its tolerance (whole percent, e.g. 5 for :39A: 05/05): lowest and highest drawing,
 * computed exactly. The lowest is rounded UP and the highest DOWN to the minor unit, so a value inside is always
 * inside the exact window.
 */
export function toleranceWindow(amountMinor: bigint, plusPct: number, minusPct: number): { min: bigint; max: bigint } {
  const plus = BigInt(plusPct), minus = BigInt(minusPct);
  const lowNum = amountMinor * (100n - minus);
  const min = lowNum / 100n + (lowNum % 100n === 0n ? 0n : 1n);
  const max = (amountMinor * (100n + plus)) / 100n;
  return { min, max };
}

/** amount × pct / 100, rounded UP to the minor unit (a minimum cover is never understated). */
export function percentOfCeil(amountMinor: bigint, pct: number): bigint {
  const n = amountMinor * BigInt(pct);
  return n / 100n + (n % 100n === 0n ? 0n : 1n);
}

/** A quantity as a decimal string compared exactly: "8,000" / "8000.0" → scaled bigint at 6 decimals. */
export function parseQuantity(text: string): bigint | null {
  const s = String(text ?? "").trim().replace(/\s+/g, "");
  if (!s) return null;
  const plain = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s;
  if (!/^\d{1,15}(\.\d{1,6})?$/.test(plain)) return null;
  const [w, f = ""] = plain.split(".");
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
}
