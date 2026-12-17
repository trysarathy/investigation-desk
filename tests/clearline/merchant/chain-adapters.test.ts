/**
 * Platform plan A5: the USDC adapter interface. Base is registered first: Circle's native USDC (6 decimals), finality at
 * the finalized block, read only with CLEARLINE_CHAIN_BASE=1 and BASE_RPC_URL, and the live client reads Base through
 * the adapter. Nothing here calls a real network (recorded transport, no exchanges).
 */
import { describe, expect, it } from "vitest";
import {
  BASE_USDC_ADAPTER, DEFAULT_RATE_LIMITS, EthereumReader, FallbackChainReader, MemoryChainFactCache, RateLimiter, USDC_ADAPTERS, fakeRuntime, isEvmAddress,
  liveReadersFromEnv, recordedTransport, usdcAdapter, usdcAdapterStatus,
} from "@/lib/clearline/merchant/chain";
import { USDC_BASE } from "@/lib/clearline/merchant/chain/networks";
import { guardRealFetch } from "./chain-helpers";

guardRealFetch();

describe("the Base USDC adapter", () => {
  it("is registered, reads Circle's native USDC with 6 decimals, final at the finalized block, behind CLEARLINE_CHAIN_BASE", () => {
    expect(Object.keys(USDC_ADAPTERS)).toEqual(["base"]);
    expect(usdcAdapter("base")).toBe(BASE_USDC_ADAPTER);
    expect(usdcAdapter("polygon")).toBeUndefined(); // registers later
    expect(BASE_USDC_ADAPTER.token).toEqual({ network: "base", contract: USDC_BASE, symbol: "USDC", decimals: 6 });
    expect(USDC_BASE).toBe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    expect(BASE_USDC_ADAPTER.finality).toEqual({ kind: "finalized_tag" });
    expect([BASE_USDC_ADAPTER.flag, BASE_USDC_ADAPTER.primaryEnv, BASE_USDC_ADAPTER.fallbackEnv]).toEqual(["CLEARLINE_CHAIN_BASE", "BASE_RPC_URL", "BASE_FALLBACK_RPC_URL"]);
  });

  it("checks addresses: 0x + 40 hex, and a mixed-case address must carry a valid EIP-55 checksum", () => {
    expect(isEvmAddress(USDC_BASE)).toBe(true); // checksummed
    expect(isEvmAddress(USDC_BASE.toLowerCase())).toBe(true);
    expect(isEvmAddress("0x" + USDC_BASE.slice(2).toUpperCase())).toBe(true);
    const flipped = USDC_BASE.replace("fCD6", "FCD6"); // one letter's case changed: the checksum no longer holds
    expect(isEvmAddress(flipped)).toBe(false);
    for (const bad of ["", "0x833589", "833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", USDC_BASE + "00"]) expect(BASE_USDC_ADAPTER.isAddress(bad), bad).toBe(false);
  });

  it("builds a read-only Base reader for an endpoint", () => {
    const runtime = fakeRuntime();
    const r = BASE_USDC_ADAPTER.reader({ rpcUrl: "https://base.example.invalid/k", provider: "primary", transport: recordedTransport([]), runtime, cache: new MemoryChainFactCache(), limiter: new RateLimiter(DEFAULT_RATE_LIMITS["evm-rpc"], runtime) });
    expect(r).toBeInstanceOf(EthereumReader);
    expect(r.network).toBe("base");
  });
});

describe("Base is off by default and says why", () => {
  it("status: off without the flag, off without the endpoint, on with both", () => {
    expect(usdcAdapterStatus({})).toEqual([{ network: "base", name: "Base", on: false, reason: "Base chain reads are off (CLEARLINE_CHAIN_BASE is not 1)" }]);
    expect(usdcAdapterStatus({ CLEARLINE_CHAIN_BASE: "true", BASE_RPC_URL: "https://base.example.invalid/k" })[0].on).toBe(false);
    expect(usdcAdapterStatus({ CLEARLINE_CHAIN_BASE: "1" })).toEqual([{ network: "base", name: "Base", on: false, reason: "BASE_RPC_URL is not set" }]);
    expect(usdcAdapterStatus({ CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://base.example.invalid/k" })).toEqual([{ network: "base", name: "Base", on: true }]);
  });

  it("the live client reads Base through the adapter, with a fallback when a second, independent endpoint is set", () => {
    const transport = recordedTransport([]);
    const env = { CLEARLINE_CHAIN_LIVE: "1", CLEARLINE_CHAIN_BASE: "1", BASE_RPC_URL: "https://base.example.invalid/k" };
    const one = liveReadersFromEnv(env, { transport });
    expect(one.byNetwork?.base).toBeInstanceOf(EthereumReader);
    expect(one.byNetwork?.base?.network).toBe("base");
    expect(one.missing?.base).toBeUndefined();
    const two = liveReadersFromEnv({ ...env, BASE_FALLBACK_RPC_URL: "https://base2.example.invalid/k" }, { transport });
    expect(two.byNetwork?.base).toBeInstanceOf(FallbackChainReader);
    expect(liveReadersFromEnv({ CLEARLINE_CHAIN_LIVE: "1", BASE_RPC_URL: "https://base.example.invalid/k" }, { transport }).byNetwork?.base).toBeUndefined();
    expect(transport.calls).toEqual([]);
  });
});
