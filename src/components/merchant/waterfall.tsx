/**
 * "Where the money went" on the /control payment and exception pages (W3 part 2, decision B50): the shared
 * CostWaterfall fed from the merchant engine's stored ledger part and current differences. A token-priced invoice
 * without a recorded rate, or a non-fiat currency, gets a sentence instead of a waterfall (never 0).
 */
import { CostWaterfall } from "@/components/ui";
import { FIAT_DECIMALS, type FiatCurrency } from "@/lib/clearline/merchant";
import { waterfallFromMatch, type WaterfallDifference, type WaterfallLedger } from "@/lib/clearline/merchant/waterfall";
import s from "@/components/control/control.module.css";

export function MerchantWaterfall({ ledger, differences, toleranceMinor, unknownFiat, testId }: {
  ledger: WaterfallLedger; differences: readonly WaterfallDifference[]; toleranceMinor: bigint | null; unknownFiat: boolean; testId: string;
}) {
  const decimals = FIAT_DECIMALS[ledger.invoice.currency as FiatCurrency];
  const w = decimals === undefined ? null : waterfallFromMatch(ledger, differences, toleranceMinor ?? 0n, decimals, unknownFiat);
  return (
    <section className={s.section} aria-labelledby={`${testId}-h`} data-testid={testId}>
      <h2 className={s.h2} id={`${testId}-h`}>Where the money went</h2>
      {w ? <CostWaterfall {...w} noTolerance={toleranceMinor === null} />
        : <p className={s.small}>No waterfall yet: this invoice is priced in a token and needs a rate before its fiat amounts are known.</p>}
    </section>
  );
}
