/**
 * Issuer freeze check, read-only. Tether (USDT) and Circle (USDC) can freeze an address on their token contracts.
 * Each contract has a public view function for it:
 *   USDT (Ethereum and Tron): isBlackListed(address)  selector 0xe47d6060
 *   USDC (Ethereum):          isBlacklisted(address)  selector 0xfe575a87
 * The selectors are checked against keccak256 of the signatures in the tests, not recalled.
 *
 * This module sends exactly one kind of request per network, and nothing else:
 *   Ethereum: JSON-RPC `eth_call` to an ALLOWLISTED token contract with that token's freeze selector, at "latest".
 *   Tron:     TronGrid `wallet/triggerconstantcontract` (a constant call: it runs the view function and broadcasts
 *             nothing) to USDT with function_selector "isBlackListed(address)".
 * Nothing here signs, sends or holds a key. The request builders refuse any other contract or function.
 *
 * Result: `frozen`, `not_frozen` or `unknown`. "Unknown" (the provider failed, timed out, or answered something that
 * is not a 32-byte 0 or 1) must NEVER be read as "not frozen": callers treat it as "could not check".
 * A freeze is a fact at the block the provider read, not a judgement about the sender.
 */
import { TOKENS, USDC_ETHEREUM, USDT_ETHEREUM, USDT_TRON, normAddress } from "../config";
import type { TokenConfig } from "../types";
import { tronBase58ToHex20 } from "./base58";
import type { Evidence } from "./model";
import { type ReaderDeps, type ReaderOptions, fetchJson, isObj, makeDeps } from "./reader-common";
import { type HttpRequest, Secrets } from "./transport";
import { TRONGRID_DEFAULT_BASE_URL } from "./tron";

export type FreezeNetwork = "ethereum" | "tron";
export interface FreezeFunction { network: FreezeNetwork; contract: string; symbol: "USDT" | "USDC"; fn: "isBlackListed" | "isBlacklisted"; selector: string }

export const FREEZE_FUNCTIONS: readonly FreezeFunction[] = [
  { network: "ethereum", contract: USDT_ETHEREUM, symbol: "USDT", fn: "isBlackListed", selector: "0xe47d6060" },
  { network: "ethereum", contract: USDC_ETHEREUM, symbol: "USDC", fn: "isBlacklisted", selector: "0xfe575a87" },
  { network: "tron", contract: USDT_TRON, symbol: "USDT", fn: "isBlackListed", selector: "0xe47d6060" },
];

export type FreezeStatus = "frozen" | "not_frozen" | "unknown";
export interface FreezeResult {
  network: FreezeNetwork; contract: string; symbol: "USDT" | "USDC"; address: string;
  status: FreezeStatus;
  /** Plain words for the payment page. */
  reason: string;
  evidence: Evidence[];
}

export const FREEZE_WORDS: Record<FreezeStatus, string> = {
  frozen: "The token issuer has frozen this address",
  not_frozen: "Not frozen by the token issuer when checked",
  unknown: "Could not check whether the token issuer has frozen this address",
};

/** The freeze function for (network, contract), only if the contract is on the token allowlist too. */
export function freezeFunctionFor(network: string, contract: string, allow: readonly TokenConfig[] = TOKENS): FreezeFunction | undefined {
  const f = FREEZE_FUNCTIONS.find((x) => x.network === network && normAddress(network, x.contract) === normAddress(network, contract));
  if (!f) return undefined;
  return allow.some((t) => t.network === network && normAddress(network, t.contract) === normAddress(network, contract)) ? f : undefined;
}

/** The 20-byte address as 64 hex characters (ABI word), or undefined when it is not a valid address. */
export function addressWord(network: FreezeNetwork, address: string): string | undefined {
  if (network === "ethereum") return /^0x[0-9a-fA-F]{40}$/.test(address) ? address.slice(2).toLowerCase().padStart(64, "0") : undefined;
  try { return tronBase58ToHex20(address).replace(/^0x/, "").toLowerCase().padStart(64, "0"); } catch { return undefined; }
}

/** A 32-byte ABI bool: exactly 0 → false, exactly 1 → true, anything else → undefined (never guessed). */
export function decodeBool(hex: unknown): boolean | undefined {
  if (typeof hex !== "string") return undefined;
  const h = hex.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(h)) return undefined;
  const v = BigInt(`0x${h}`);
  return v === 0n ? false : v === 1n ? true : undefined;
}

/** Ethereum: the eth_call request body, or undefined for a contract or address this check does not cover. */
export function ethFreezeCall(contract: string, address: string, id = 1): string | undefined {
  const f = freezeFunctionFor("ethereum", contract);
  const word = addressWord("ethereum", address);
  if (!f || !word) return undefined;
  return JSON.stringify({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: f.contract.toLowerCase(), data: `${f.selector}${word}` }, "latest"] });
}

/** Tron: the triggerconstantcontract body, or undefined for a contract or address this check does not cover. */
export function tronFreezeCall(contract: string, address: string): string | undefined {
  const f = freezeFunctionFor("tron", contract);
  const word = addressWord("tron", address);
  if (!f || !word) return undefined;
  return JSON.stringify({ owner_address: f.contract, contract_address: f.contract, function_selector: `${f.fn}(address)`, parameter: word, visible: true });
}

export interface FreezeReaderOptions extends ReaderOptions { rpcUrl?: string; tronBaseUrl?: string; tronApiKey?: string }

/** Reads issuer freezes. Never throws: every failure is `unknown` with a redacted reason. */
export class FreezeReader {
  private readonly eth?: { d: ReaderDeps; url: string };
  private readonly tron: { d: ReaderDeps; base: string; headers: Record<string, string> };

  constructor(o: FreezeReaderOptions) {
    if (o.rpcUrl) this.eth = { d: makeDeps("ethereum-rpc", o, new Secrets(Secrets.fromUrl(o.rpcUrl))), url: o.rpcUrl };
    this.tron = {
      d: makeDeps("trongrid", o, new Secrets([o.tronApiKey, ...Secrets.fromUrl(o.tronBaseUrl)])),
      base: (o.tronBaseUrl ?? TRONGRID_DEFAULT_BASE_URL).replace(/\/+$/, ""),
      headers: { accept: "application/json", "content-type": "application/json", ...(o.tronApiKey ? { "TRON-PRO-API-KEY": o.tronApiKey } : {}) },
    };
  }

  async check(network: string, contract: string, address: string): Promise<FreezeResult> {
    const f = freezeFunctionFor(network, contract);
    const base = { network: (network === "tron" ? "tron" : "ethereum") as FreezeNetwork, contract, symbol: f?.symbol ?? ("USDT" as const), address };
    const unknown = (reason: string, evidence: Evidence[] = []): FreezeResult => ({ ...base, status: "unknown", reason, evidence });
    if (!f) return unknown("This token has no issuer freeze check (only USDT and USDC on Ethereum, USDT on Tron).");

    let req: HttpRequest, method: string, pick: (j: unknown) => unknown;
    if (f.network === "ethereum") {
      const body = ethFreezeCall(contract, address);
      if (!this.eth) return unknown("No Ethereum RPC is configured, so the freeze check was not run.");
      if (!body) return unknown("Not a valid Ethereum address.");
      req = { url: this.eth.url, method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body };
      method = "eth_call";
      pick = (j) => (isObj(j) && !isObj(j.error) ? j.result : undefined);
    } else {
      const body = tronFreezeCall(contract, address);
      if (!body) return unknown("Not a valid Tron address.");
      req = { url: `${this.tron.base}/wallet/triggerconstantcontract`, method: "POST", headers: { ...this.tron.headers }, body };
      method = "wallet/triggerconstantcontract";
      pick = (j) => {
        if (!isObj(j)) return undefined;
        if (isObj(j.result) && j.result.result !== true) return undefined;
        return Array.isArray(j.constant_result) ? j.constant_result[0] : undefined;
      };
    }
    const d = f.network === "ethereum" ? this.eth!.d : this.tron.d;
    const r = await fetchJson(d, req, method);
    if (!r.ok) return unknown(r.reason, [r.evidence]);
    const v = decodeBool(pick(r.json));
    if (v === undefined) return unknown(`${d.source} ${method}: the answer was not a clear yes or no`, [r.evidence]);
    return { ...base, status: v ? "frozen" : "not_frozen", reason: FREEZE_WORDS[v ? "frozen" : "not_frozen"], evidence: [r.evidence] };
  }
}
