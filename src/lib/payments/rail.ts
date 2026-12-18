/**
 * The clear line for a payment (master prompt v3 §3 WOW 3, §8): maps the payment's legs onto the five rail stages
 * Invoice → Provider record → On-chain transfer → Settlement batch → Bank credit, so the payments table (MiniRail)
 * and the payment page (EvidenceRail) say the same thing. Pure; no React.
 *
 * Rules (docs/DECISIONS.md, Build row "clear line from legs"):
 * - A provider record is a claim. It is proven only when the on-chain transfer is also linked; otherwise "claimed".
 * - Under review is pending (waiting for a person), never proven. A failed chain lookup is pending, never missing.
 * - Expected but absent is missing (crimson break). No records of that kind imported is pending, and says so.
 * - Settlement batches are not tracked on this payment model yet (batch view is Step 10): always pending, saying so.
 * - The ledger leg is the accounting side, not one of the five proof stages, so it is not on the rail.
 */
import type { RailInput, RailState } from "@/components/ui/rail";
import type { ContractCheck, HashPillInput } from "@/components/ui/safety";
import { TOKENS } from "@/lib/clearline/merchant/config";
import type { ChainTransferRecord, InstructionRecord, Leg, LegName } from "./types";

export const SETTLEMENT_NOT_TRACKED = "settlement batch records (not tracked for this payment yet)";

function legNode(l: Leg): { state: RailState; waitingFor?: string } {
  switch (l.state) {
    case "linked": return l.reviewId ? { state: "pending", waitingFor: "a person's review" } : { state: "proven" };
    case "needs_review": return { state: "pending", waitingFor: "a person's review" };
    case "missing": return { state: "missing" };
    case "unknown": return { state: "pending", waitingFor: "a lookup that failed to be retried" };
    case "not_applicable": return { state: "pending", waitingFor: "records of this kind to be imported" };
  }
}

export function railFromLegs(legs: Record<LegName, Leg>): RailInput {
  const chain = legNode(legs.chain);
  const provider = legNode(legs.provider);
  const providerNode = provider.state === "proven" && chain.state !== "proven" ? { state: "claimed" as const } : provider;
  return [
    { stage: "invoice", ...legNode(legs.instruction) },
    { stage: "provider", ...providerNode },
    { stage: "chain", ...chain },
    { stage: "settlement", state: "pending", waitingFor: SETTLEMENT_NOT_TRACKED },
    { stage: "bank", ...legNode(legs.bank) },
  ];
}

/**
 * The HashPill for an on-chain transfer on the payment page: hash, token · network badge, and the checks as words.
 * Contract check against the issuer contracts Clearline reads (merchant `TOKENS`, Ethereum USDT/USDC and Tron USDT):
 * same network + symbol and the same contract → canonical; same network + symbol, different contract → not canonical;
 * a network or token Clearline does not hold the issuer contract for → unchecked (said in words, never assumed fine).
 * Expected network and token come from the instruction, when it names them.
 */
export function chainPill(t: ChainTransferRecord, instruction?: InstructionRecord): HashPillInput {
  return {
    value: t.chain === "tron" ? t.txHash : `0x${t.txHash}`, // stored lower-case without 0x (the join key)
    network: t.chain,
    token: t.token ?? null,
    expectedNetwork: instruction?.chain ?? null,
    expectedToken: instruction?.token ?? null,
    contractCheck: contractCheck(t.chain, t.token, t.tokenContract),
  };
}

export function contractCheck(network: string, symbol?: string, contract?: string): ContractCheck {
  if (!symbol || !contract) return "unchecked";
  const known = TOKENS.filter((k) => k.network === network && k.symbol === symbol);
  if (!known.length) return "unchecked";
  return known.some((k) => k.contract.toLowerCase() === contract.toLowerCase()) ? "canonical" : "not_canonical";
}
