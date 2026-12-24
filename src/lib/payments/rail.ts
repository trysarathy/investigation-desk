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
import { TOKENS, tokenKey } from "@/lib/clearline/merchant/config";
import type { WaterfallInput } from "@/components/ui/waterfall";
import type { ChainTransferRecord, InstructionRecord, Leg, LegName, ProviderRecord } from "./types";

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
  return known.some((k) => tokenKey(network, k.contract) === tokenKey(network, contract)) ? "canonical" : "not_canonical";
}

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const places = (v: string): number => DECIMAL.exec(v.trim())?.[3]?.length ?? 0;

/** An exact decimal string to minor units at `decimals` places. Throws rather than round. */
export function decimalToMinor(value: string, decimals: number): bigint {
  const m = DECIMAL.exec(value.trim());
  if (!m) throw new Error(`Not a plain decimal: ${value}`);
  const [, sign, int, frac = ""] = m;
  if (/[1-9]/.test(frac.slice(decimals))) throw new Error(`${value} has more than ${decimals} decimal places`);
  const v = BigInt(int + frac.slice(0, decimals).padEnd(decimals, "0")); // only zeros are dropped
  return sign === "-" ? -v : v;
}

export interface PaymentWaterfall { input: WaterfallInput | null; reason?: string; notes: string[] }

/**
 * The cost waterfall for one payment (WOW 3), from linked records only (docs/DECISIONS.md, Build row "payment
 * waterfall"). Start: the instruction amount. Received: the sum of linked, successful on-chain transfers. Provider
 * fee rows are reported separately by the provider, so they are listed, never netted out of the transfer; network
 * fees are paid in the chain's own coin by the sender, so they never change the token amount; no FX step unless a
 * rate is recorded (none is today, so a token mismatch says so instead of computing). No tolerance: any difference
 * stays open.
 */
export function waterfallFromPayment(instruction: InstructionRecord | undefined, transfers: readonly ChainTransferRecord[], fees: readonly ProviderRecord[]): PaymentWaterfall {
  const notes: string[] = [];
  if (!instruction) return { input: null, reason: "No invoice or instruction is linked, so there is no amount to start from.", notes };
  const received = transfers.filter((t) => t.txStatus === "success" && t.amount !== undefined);
  if (!received.length) return { input: null, reason: "No on-chain transfer is linked yet, so nothing has been received to compare.", notes };
  const want = instruction.token;
  const other = received.find((t) => want && t.token && t.token !== want);
  if (other) return { input: null, reason: `The transfer is in ${other.token} but the instruction asks for ${want}. No exchange rate is recorded, so the difference is not computed.`, notes };
  const amounts = [instruction.amount, ...received.map((t) => t.amount!), ...fees.map((f) => f.amount)];
  const bad = amounts.find((a) => !DECIMAL.test(a.trim()));
  if (bad !== undefined) return { input: null, reason: `The amount "${bad}" is not a plain decimal, so the difference is not computed.`, notes };
  // The instruction's own places, widened only by digits that carry value: an 18-decimal chain amount ending in
  // zeros shows at the instruction's precision, exactly; a digit that is not zero is always shown.
  const significant = (a: string) => places(a.trim().replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));
  const decimals = Math.max(places(instruction.amount), ...amounts.map(significant));
  const currency = want ?? received[0].token ?? "";
  if (fees.length) {
    const total = fees.reduce((s, f) => s + (decimalToMinor(f.amount, decimals) < 0n ? -decimalToMinor(f.amount, decimals) : decimalToMinor(f.amount, decimals)), 0n);
    const feeDecimals = Math.max(0, ...fees.map((f) => places(f.amount)));
    notes.push(`Provider fees reported as separate rows (not deducted from the transfer): ${trimTo(total, decimals, feeDecimals)} ${fees[0].currency ?? currency}.`);
  }
  notes.push("Network fees are paid by the sender in the chain's own coin, so they do not change the amount received.");
  return {
    input: {
      currency, decimals, invoiceMinor: decimalToMinor(instruction.amount, decimals), steps: [],
      receivedMinor: received.reduce((s, t) => s + decimalToMinor(t.amount!, decimals), 0n), toleranceMinor: 0n, noTolerance: true,
    },
    notes,
  };
}

/** Minor units at `from` places shown at `to` places (to ≤ from; the dropped digits are zeros by construction). */
function trimTo(v: bigint, from: number, to: number): string {
  const s = (v / 10n ** BigInt(from - to)).toString().padStart(to + 1, "0");
  return to ? `${s.slice(0, -to)}.${s.slice(-to)}` : s;
}
