/**
 * Platform plan A5: one small interface for "read USDC on network X", so a network is added by registering an adapter
 * instead of editing the client. Base is the first (and only) adapter; Polygon, Arbitrum One and Solana keep their
 * current wiring in client.ts and register here later.
 *
 * An adapter only says HOW to read a network. Whether it is read is still the network's flag (exactly "1") plus its
 * endpoint setting, and whether payments on it can match is still network_config / token_config (an owner's approval).
 */
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex } from "@noble/hashes/utils";
import type { TokenConfig } from "../types";
import type { ChainReader } from "./fallback";
import { EthereumReader } from "./ethereum";
import { readerRuleFor } from "./finality";
import type { ChainNetwork } from "./model";
import { type FinalityRule, isEip55Checksummed, NETWORK_READ_SPECS, networkFlagOn } from "./networks";
import type { ChainFactCache, RateLimiter, Runtime } from "./resilience";
import type { HttpTransport } from "./transport";

export interface AdapterReaderDeps {
  rpcUrl: string;
  /** "primary" or "fallback": shown in health and conflict reasons. */
  provider: string;
  transport: HttpTransport;
  runtime: Runtime;
  cache: ChainFactCache;
  limiter: RateLimiter;
}

export interface UsdcAdapter {
  network: ChainNetwork;
  name: string;
  /** The issuer's native USDC on this network (never a bridged variant). */
  token: TokenConfig;
  finality: FinalityRule;
  /** Must be exactly "1" for live reads; off by default. */
  flag: string;
  primaryEnv: string;
  fallbackEnv: string;
  /** The rate-limit bucket the reader uses (resilience.ts DEFAULT_RATE_LIMITS). */
  rateLimitSource: "evm-rpc" | "solana-rpc";
  /** A well-formed receiving address on this network (a mixed-case EVM address must carry a valid EIP-55 checksum). */
  isAddress(address: string): boolean;
  /** A read-only reader for one endpoint. */
  reader(d: AdapterReaderDeps): ChainReader;
}

const keccakHex = (s: string) => bytesToHex(keccak_256(new TextEncoder().encode(s)));

/** 0x + 40 hex; all-lower or all-upper is accepted as unchecksummed, mixed case must pass EIP-55. */
export function isEvmAddress(address: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return false;
  const body = address.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return isEip55Checksummed(address, keccakHex);
}

const base = NETWORK_READ_SPECS.base;
export const BASE_USDC_ADAPTER: UsdcAdapter = {
  network: "base",
  name: base.name,
  token: base.tokens[0],
  finality: readerRuleFor("base", base.finality),
  flag: base.flag!,
  primaryEnv: base.primaryEnv,
  fallbackEnv: base.fallbackEnv,
  rateLimitSource: "evm-rpc",
  isAddress: isEvmAddress,
  reader: (d) => new EthereumReader({ transport: d.transport, runtime: d.runtime, cache: d.cache, limiter: d.limiter, rpcUrl: d.rpcUrl, network: "base", provider: d.provider, finality: BASE_USDC_ADAPTER.finality }),
};

/** Registered adapters. Base first; the other flagged networks register here as they move over. */
export const USDC_ADAPTERS: Readonly<Partial<Record<ChainNetwork, UsdcAdapter>>> = { base: BASE_USDC_ADAPTER };

export const usdcAdapter = (network: ChainNetwork): UsdcAdapter | undefined => USDC_ADAPTERS[network];

export type AdapterStatus = { network: ChainNetwork; name: string; on: true } | { network: ChainNetwork; name: string; on: false; reason: string };

/** Whether each registered adapter would read live, and if not, why, in words (never the endpoint itself). */
export function usdcAdapterStatus(env: Record<string, string | undefined>): AdapterStatus[] {
  return Object.values(USDC_ADAPTERS).map((a) => {
    if (!networkFlagOn(a.network, env)) return { network: a.network, name: a.name, on: false, reason: `${a.name} chain reads are off (${a.flag} is not 1)` };
    if (!env[a.primaryEnv]) return { network: a.network, name: a.name, on: false, reason: `${a.primaryEnv} is not set` };
    return { network: a.network, name: a.name, on: true };
  });
}
