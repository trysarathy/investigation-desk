/**
 * "Where the money went" for a merchant-engine payment (master prompt v3 §3 WOW 3, W3 part 2 on /control): maps the
 * stored ledger part and the current differences onto the shared CostWaterfall input (src/components/ui/waterfall).
 * Pure; integer minor units only. Decision B50 (wired on the /control payment and exception pages through MerchantWaterfall):
 * - Invoice = the ledger's invoice amount; Received = what the ledger credited (the provider's credit at its rate).
 * - Differences that explain a cost become steps: provider_fee → provider fee, sender_side_fee → network fee,
 *   rate_difference / requote_after_expiry → FX. Every other difference (under/over payment, unexplained, …) is not a
 *   cost, so it is left to show as the signed residual, never hidden inside a step.
 * - The tolerance is the entity's band on the invoice amount (toleranceBand, the engine's M4 rule), passed in.
 * - A token-priced invoice without a recorded rate has no fiat waterfall: null (the page says "needs a rate").
 */
import type { WaterfallInput, WaterfallStep } from "@/components/ui/waterfall";

const STEP: Record<string, { kind: WaterfallStep["kind"]; label: string }> = {
  provider_fee: { kind: "provider_fee", label: "Provider fee" },
  sender_side_fee: { kind: "network_fee", label: "Network fee (paid by the sender)" },
  rate_difference: { kind: "fx", label: "FX difference" },
  requote_after_expiry: { kind: "fx", label: "Re-quote after expiry" },
};

export interface WaterfallLedger { invoice: { amountMinor: string | null; currency: string }; creditedMinor: string }
export interface WaterfallDifference { type: string; amountMinor: string; currency: string }

export function waterfallFromMatch(ledger: WaterfallLedger, differences: readonly WaterfallDifference[], toleranceMinor: bigint, decimals: number, unknownFiat = false): WaterfallInput | null {
  if (unknownFiat || ledger.invoice.amountMinor === null) return null;
  const cur = ledger.invoice.currency;
  const steps: WaterfallStep[] = differences.filter((d) => STEP[d.type] && d.currency === cur)
    .map((d) => ({ ...STEP[d.type], amountMinor: BigInt(d.amountMinor) }));
  return { currency: cur, decimals, invoiceMinor: BigInt(ledger.invoice.amountMinor), steps, receivedMinor: BigInt(ledger.creditedMinor), toleranceMinor };
}
