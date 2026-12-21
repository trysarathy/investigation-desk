/**
 * v4 P3 (B100): an exchange rate a person records, e.g. "1 USDT = 1.3500 SGD". Pure: reads what was typed, exactly, and
 * names the instant it counts from in the company's own time zone. Nothing is rounded, looked up or assumed.
 */
import { FIAT_DECIMALS } from "./config";
import { STATED } from "./receipt";

export interface RateInput { entityId: string; symbol: string; currency: string; rate: string; date: string; time: string; source: string }
export interface RateToRecord { entityId: string; pair: string; rate: string; observedAt: string; source: string }
export type RateRead = { ok: true; value: RateToRecord } | { ok: false; code: string; message: string };

/** The instant of a wall-clock date and time at a fixed offset, or null when that date or time does not exist. */
export function instantAt(date: string, time: string, utcOffsetMinutes: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const local = new Date(`${date}T${time}:00.000Z`);
  if (Number.isNaN(local.getTime()) || local.toISOString().slice(0, 10) !== date) return null; // 31 Feb
  return new Date(local.getTime() - utcOffsetMinutes * 60_000).toISOString();
}

export function readRate(i: RateInput, o: { symbols: readonly string[]; utcOffsetMinutes: number; now: string }): RateRead {
  const no = (code: string, message: string): RateRead => ({ ok: false, code, message });
  if (!o.symbols.includes(i.symbol)) return no("RATE_TOKEN", `${i.symbol} is not a token Clearline reads.`);
  if (!(i.currency in FIAT_DECIMALS)) return no("RATE_CURRENCY", `${i.currency} is not a supported currency.`);
  const text = i.rate.trim();
  if (!/^\d{1,9}(\.\d{1,10})?$/.test(text) || !/[1-9]/.test(text)) return no("RATE_INVALID", "Type the rate as a plain number above zero, for example 1.3500 (up to 10 decimals).");
  const observedAt = instantAt(i.date, i.time, o.utcOffsetMinutes);
  if (!observedAt) return no("RATE_TIME", "Give a real date and a time, for example 2026-11-24 and 00:00.");
  if (Date.parse(observedAt) > Date.parse(o.now)) return no("RATE_FUTURE", "This date and time have not happened yet. Record a rate once it is known.");
  const source = i.source.trim().replace(/\s+/g, " ");
  if (source.length < 3 || source.length > 120) return no("RATE_SOURCE", "Say where the rate is from, in 3 to 120 characters, for example a bank or an exchange and which price.");
  // that prefix marks a rate used for one payment only (receipt.ts); a recorded rate must never look like one
  if (source.toLowerCase().startsWith(STATED.trim().toLowerCase())) return no("RATE_SOURCE", "Name the bank, exchange or publisher the rate is from.");
  return { ok: true, value: { entityId: i.entityId, pair: `${i.symbol}/${i.currency}`, rate: text, observedAt, source } };
}

/** "1 USDT = 1.3500 SGD" */
export const rateText = (pair: string, rate: string) => { const [a, b] = pair.split("/"); return `1 ${a} = ${rate} ${b}`; };
