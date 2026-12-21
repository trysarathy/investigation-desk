/**
 * v4 M3b (mockup 02-transactions-dark): the Transactions toolbar's "Wallet" and date-range pills.
 * - Wallet: a payment is kept when one of its transfers was received at that address (the To column).
 * - Dates: a payment is kept when one of its transfers falls on a day in the range, counted in the entity's own
 *   local day (its fixed UTC offset, the same "merchant day" the bridge and journal use), both ends included.
 * Pure: the server passes the stored values; nothing here reads the database.
 */
import { localDate } from "./amounts";

/** EVM addresses are hex, so case does not matter; Tron and Solana addresses are base58, where case is part of the address. */
const EVM = /^0x[0-9a-fA-F]{40}$/;
export function sameAddress(a: string, b: string): boolean {
  return EVM.test(a) && EVM.test(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** True when the wallet filter is empty or one of the receiving addresses is that wallet. */
export function walletMatches(wallet: string | undefined, receivers: readonly string[]): boolean {
  return !wallet || receivers.some((r) => sameAddress(r, wallet));
}

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * True when no range is set, or one transfer's local day is within [from, to]. Either end may be open.
 * A payment with no transfer (nothing received yet) has no day, so a set range leaves it out.
 */
export function inDayRange(times: readonly string[], utcOffsetMinutes: number, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  return times.some((ts) => {
    if (!Number.isFinite(Date.parse(ts))) return false;
    const d = localDate(ts, utcOffsetMinutes);
    return (!from || d >= from) && (!to || d <= to);
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** The pill's text, as in the mockup: "1 Nov – 1 Dec", "From 1 Nov", "Until 1 Dec", or "Any date". */
export function periodLabel(from?: string, to?: string): string {
  const f = from && ISO_DAY.test(from) ? from : undefined, t = to && ISO_DAY.test(to) ? to : undefined;
  if (f && t) return `${short(f)} – ${short(t)}`;
  if (f) return `From ${short(f)}`;
  if (t) return `Until ${short(t)}`;
  return "Any date";
}

export interface WalletOption { address: string; label: string }

/** One option per receiving address, named "Treasury – Tron (Tron)"; the same address on two entities is listed once. */
export function walletOptions(rows: readonly { network: string; address: string; label: string }[], networkName: (n: string) => string = (n) => n): WalletOption[] {
  const out: WalletOption[] = [];
  for (const r of rows) {
    if (out.some((o) => sameAddress(o.address, r.address))) continue;
    out.push({ address: r.address, label: `${r.label} (${networkName(r.network)})` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}
