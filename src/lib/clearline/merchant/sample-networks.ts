/**
 * v4 M4: the networks a SAMPLE COMPANY reconciles on. The sales demo shows Ethereum, Base, Tron and Solana, but Base and
 * Solana stay disabled in network_config for every real workspace (enabling them is the founder's decision). Only an
 * organisation whose data mode is 'sample_company' (fictional data, sample chain source) gets them, in memory. Pure.
 */
import type { NetworkId } from "./types";
import { isSampleCompanyMode } from "../data-mode";

/**
 * Base: 6,000 blocks is about 20 minutes, when a Base block is final on Ethereum (a block every 200 ms since 5 Nov 2026:
 * docs.base.org/upgrades/denim/200ms-blocks; docs.base.org/specifications/transactions/transaction-finality).
 * Solana keeps the stored depth of 32 blocks.
 */
export const SAMPLE_COMPANY_DEPTHS: Readonly<Partial<Record<NetworkId, number>>> = { base: 6_000, solana: 32 };

/** The rows a workspace works with: unchanged for every mode but 'sample_company'; a stored depth is only ever raised. */
export function networksForMode<T extends { network: string; confirmationsRequired: number; enabled: boolean }>(mode: string | null | undefined, rows: readonly T[]): T[] {
  if (!isSampleCompanyMode(mode)) return [...rows];
  return rows.map((r) => {
    const depth = SAMPLE_COMPANY_DEPTHS[r.network as NetworkId];
    return depth === undefined ? r : { ...r, enabled: true, confirmationsRequired: Math.max(depth, r.confirmationsRequired) };
  });
}
