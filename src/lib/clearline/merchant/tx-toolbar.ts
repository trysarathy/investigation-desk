/**
 * v4 M3b (mockup 02-transactions-dark): the compact Transactions toolbar.
 * One row: search, Chain, Token, then "+ Filter" for the rest (entity, difference type, settlement batch, age).
 * Every active filter is also shown as a chip with a remove (×) link, as in the mockup ("Chain: Base ×").
 * Pure: the page passes its search params; nothing here reads the database.
 */
import { NETWORK_READ_SPECS } from "./chain/networks";
import type { ChainNetwork } from "./chain/model";
import { periodLabel } from "./tx-wallet-period";

/** Chain options: every network the read-only readers know, by their stored id, with the registry's display name. */
export const CHAIN_OPTIONS: readonly (readonly [ChainNetwork, string])[] = (Object.keys(NETWORK_READ_SPECS) as ChainNetwork[])
  .map((n) => [n, NETWORK_READ_SPECS[n].name] as const);

/** Token filter matches the stored symbol on any chain (the contract allow-list still decides what counts as a payment). */
export const TOKEN_OPTIONS = [["USDC", "USDC"], ["USDT", "USDT"]] as const;

/** Filters that live behind "+ Filter" (their search-param names). */
export const MORE_FILTER_KEYS = ["entity", "difference", "batch", "minAge", "maxAge"] as const;

export type ToolbarParams = Readonly<Record<string, string | undefined>>;

export interface FilterChip { key: string; label: string; removeHref: string }

/** How many "+ Filter" filters are set (the disclosure opens itself and shows the number when > 0). */
export function moreFiltersActive(p: ToolbarParams): number {
  return MORE_FILTER_KEYS.filter((k) => (p[k] ?? "").trim() !== "").length;
}

const BASE = "/control/merchant/payments";

function hrefWithout(p: ToolbarParams, drop: readonly string[]): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v && v.trim() !== "" && k !== "page" && !drop.includes(k)) u.set(k, v);
  const qs = u.toString();
  return `${BASE}${qs ? `?${qs}` : ""}`;
}

/**
 * The chips for the active toolbar filters, in toolbar order. Status (result / pending) is shown by the tabs, so it
 * gets no chip. Removing a chip keeps every other filter and goes back to page 1. Age at least / at most share one chip.
 */
export function filterChips(p: ToolbarParams, opts: { differenceLabel?: (v: string) => string; walletLabel?: (address: string) => string | undefined } = {}): FilterChip[] {
  const v = (k: string) => (p[k] ?? "").trim();
  const chips: FilterChip[] = [];
  const add = (key: string, label: string, drop: readonly string[] = [key]) => chips.push({ key, label, removeHref: hrefWithout(p, drop) });
  if (v("search")) add("search", `Search: ${v("search")}`);
  if (v("network")) add("network", `Chain: ${CHAIN_OPTIONS.find(([id]) => id === v("network"))?.[1] ?? v("network")}`);
  if (v("token")) add("token", `Token: ${v("token")}`);
  if (v("wallet")) add("wallet", `Wallet: ${opts.walletLabel?.(v("wallet")) ?? v("wallet")}`);
  if (v("dateFrom") || v("dateTo")) add("dates", `Dates: ${periodLabel(v("dateFrom") || undefined, v("dateTo") || undefined)}`, ["dateFrom", "dateTo"]);
  if (v("entity")) add("entity", `Entity: ${v("entity")}`);
  if (v("difference")) add("difference", `Difference: ${opts.differenceLabel ? opts.differenceLabel(v("difference")) : v("difference")}`);
  if (v("batch")) add("batch", `Batch: ${v("batch")}`);
  const min = v("minAge"), max = v("maxAge");
  if (min || max) add("age", `Age: ${min && max ? `${min}–${max}` : min ? `≥ ${min}` : `≤ ${max}`} days`, ["minAge", "maxAge"]);
  return chips;
}
