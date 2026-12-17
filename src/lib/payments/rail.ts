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
import type { Leg, LegName } from "./types";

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
