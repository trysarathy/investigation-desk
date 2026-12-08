/**
 * feat/chain-live: what one chain check found for one payment, in typed, plain-English terms the payment page shows
 * while (and after) its chain-check job runs. Pure: no I/O.
 *
 * - Allowlist: only USDT and USDC on Ethereum and USDT on TRON (config.ts TOKENS, real public contracts). A transfer on
 *   any other contract is `counterfeit_token`, whatever symbol it claims. (The engine's own rules for the same case are
 *   M1.identity.lookalike_token and M1.identity.unknown_token; this summary never decides a match, the engine does.)
 * - Decimals come from the allowlist, never from what the token contract or the provider claims: 1 USDT = 10^6 base
 *   units on both networks. Amounts are decimal strings (never floats).
 * - Final only with at least the network's required confirmations (network_config, raised by
 *   CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS) AND the reader's own finality rule; otherwise `not_final`.
 * - A transfer on a different network than the one the payment was quoted on is `wrong_network`.
 */
import { TOKENS, normAddress } from "../config";
import type { NetworkId, TokenConfig } from "../types";

export type ChainCheckFinding = "ok" | "counterfeit_token" | "wrong_network" | "not_final";

export const FINDING_WORDS: Record<ChainCheckFinding, string> = {
  ok: "Final transfer of an allowed token",
  counterfeit_token: "Counterfeit token: the contract is not on the allowlist (USDT/USDC on Ethereum, USDT on Tron)",
  wrong_network: "Sent on the wrong network",
  not_final: "Not final yet: fewer confirmations than required",
};

export interface CheckedTransfer {
  network: NetworkId; tokenContract: string; amountBaseUnits: bigint; confirmations: bigint; finalised: boolean;
}

export interface TransferFinding {
  finding: ChainCheckFinding;
  /** The allowlisted token, when the contract is on the allowlist. */
  token?: TokenConfig;
  /** The amount in whole tokens (decimal string, allowlist decimals), when the token is allowlisted. */
  amount?: string;
}

/** The allowlisted token for (network, contract), or undefined. EVM contracts compare case-insensitively; TRON exactly. */
export function allowlistedToken(network: string, contract: string, allow: readonly TokenConfig[] = TOKENS): TokenConfig | undefined {
  return allow.find((t) => t.network === network && normAddress(network, t.contract) === normAddress(network, contract));
}

/** Base units → a decimal string with exactly `decimals` places trimmed of trailing zeros ("1.5", "0.000001", "12"). */
export function unitsToDecimal(baseUnits: bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("decimals out of range");
  const neg = baseUnits < 0n, abs = neg ? -baseUnits : baseUnits;
  const s = abs.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals), frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Classify one transfer the chain returned for a payment quoted on `expectedNetwork`, needing `required` confirmations. */
export function classifyTransfer(x: CheckedTransfer, expectedNetwork: NetworkId | undefined, required: bigint, allow: readonly TokenConfig[] = TOKENS): TransferFinding {
  const token = allowlistedToken(x.network, x.tokenContract, allow);
  if (!token) return { finding: "counterfeit_token" };
  const amount = unitsToDecimal(x.amountBaseUnits, token.decimals);
  if (expectedNetwork && x.network !== expectedNetwork) return { finding: "wrong_network", token, amount };
  if (!x.finalised || x.confirmations < required) return { finding: "not_final", token, amount };
  return { finding: "ok", token, amount };
}
