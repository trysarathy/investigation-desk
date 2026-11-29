/**
 * Ledger-grade: the per-chain finality policy, the state a transfer is in (seen → confirmed (n) → final), and the
 * verification label (chain-verified with 1 or 2 sources). Pure: no I/O, no clock. docs/CHAIN_FINALITY.md.
 *
 * Policy per network:
 * - Ethereum: the finalized checkpoint. A transfer is final only when its block is at or below the node's `finalized`
 *   block tag (eth_getBlockByNumber "finalized"). The confirmation count is still recorded and shown, and the
 *   network's confirmation depth (network_config) stays a floor: both must hold.
 * - TRON: the solidified block. Final only when its block is at or below the latest solidified block
 *   (walletsolidity/getnowblock), and the depth floor holds.
 * - Any other network: a confirmation depth: network_config.confirmations_required, raised (never lowered) by
 *   CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS. (Polygon, Base and Arbitrum One also keep their finalized-tag check.)
 *
 * Why the depth stays a floor: the engine treats a transfer with fewer confirmations than network_config as pending
 * (M1.finality.pending). A policy that called such a transfer final would be overridden there; the floor keeps the two
 * consistent. An env override can therefore only make finality stricter.
 */
import type { NetworkConfig } from "../types";
import type { ChainNetwork } from "./model";
import type { FinalityRule } from "./networks";

export type FinalityPolicyKind = "finalized_checkpoint" | "solidified" | "depth";

export interface FinalityPolicy {
  network: string;
  kind: FinalityPolicyKind;
  /** The confirmation depth floor (network_config, raised by the env override). */
  confirmations: number;
  /** Where the depth came from. */
  depthSource: "network_config" | "env";
  /** Plain-English rule, as shown in the UI and exports. */
  rule: string;
}

/** The checkpoint policies; every network not listed is "depth". */
export const CHECKPOINT_POLICY: Readonly<Partial<Record<ChainNetwork, Exclude<FinalityPolicyKind, "depth">>>> = {
  ethereum: "finalized_checkpoint",
  tron: "solidified",
};

/** Env name of a network's depth override, e.g. CLEARLINE_CHAIN_POLYGON_CONFIRMATIONS. */
export const depthEnvName = (network: string) => `CLEARLINE_CHAIN_${network.toUpperCase()}_CONFIRMATIONS`;

const RULE_TEXT: Record<FinalityPolicyKind, (n: number) => string> = {
  finalized_checkpoint: (n) => `final at Ethereum's finalized checkpoint (and at least ${n} confirmations)`,
  solidified: (n) => `final once TRON has solidified the block (and at least ${n} confirmations)`,
  depth: (n) => `final at ${n} confirmations`,
};

/**
 * The policy of one network. `required` is network_config's confirmations_required for it. A malformed or lower env
 * value is ignored (the depth is never lowered by the environment).
 */
export function finalityPolicyFor(network: string, required: number, env: Record<string, string | undefined> = {}): FinalityPolicy {
  const kind: FinalityPolicyKind = CHECKPOINT_POLICY[network as ChainNetwork] ?? "depth";
  const raw = env[depthEnvName(network)];
  const override = raw !== undefined && /^\d{1,5}$/.test(raw.trim()) ? Number(raw.trim()) : undefined;
  const useEnv = override !== undefined && override > required && override <= 10_000;
  const confirmations = useEnv ? override : required;
  return { network, kind, confirmations, depthSource: useEnv ? "env" : "network_config", rule: RULE_TEXT[kind](confirmations) };
}

/** Every configured network's policy. */
export function finalityPolicies(networks: readonly NetworkConfig[], env: Record<string, string | undefined> = {}): FinalityPolicy[] {
  return networks.map((n) => finalityPolicyFor(n.network, n.confirmationsRequired, env));
}

/** The reader rule that implements a policy (what the live readers are constructed with). */
export function readerRuleFor(network: ChainNetwork, fallback: FinalityRule): FinalityRule {
  const k = CHECKPOINT_POLICY[network];
  if (k === "finalized_checkpoint") return { kind: "finalized_tag" };
  if (k === "solidified") return { kind: "solidified" };
  return fallback;
}

export type FinalityState = { state: "seen" } | { state: "confirmed"; confirmations: number } | { state: "final"; confirmations: number };

/** seen = observed with no confirmation recorded; confirmed (n) = n confirmations, not final yet; final = finalised. */
export function finalityStateOf(x: { finalised: boolean; confirmations: number }): FinalityState {
  if (x.finalised) return { state: "final", confirmations: x.confirmations };
  if (x.confirmations > 0) return { state: "confirmed", confirmations: x.confirmations };
  return { state: "seen" };
}

export function finalityStateLabel(s: FinalityState): string {
  if (s.state === "final") return "Final";
  if (s.state === "confirmed") return `Confirmed (${s.confirmations})`;
  return "Seen";
}

/**
 * The verification label of a stored fact. Only a FINAL fact read from the chain (source 'chain_client') is
 * chain-verified; "2 sources" only when two independent sources agreed on it (source_count 2). A fact stored before
 * source counts were recorded is 1 source (never assumed to be two). Anything else is not chain-verified.
 */
export function verificationLabel(x: { finalised: boolean; source: string; sourceCount?: number | null }): string {
  if (x.source !== "chain_client") return x.source === "provider_export" ? "provider claim, not chain-verified" : "recorded fixture, not chain-verified";
  if (!x.finalised) return "awaiting finality, not chain-verified yet";
  return x.sourceCount === 2 ? "chain-verified (2 sources)" : "chain-verified (1 source)";
}
