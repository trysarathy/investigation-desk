/** Suggested fix panel on the exception page (master prompt v3 §3 WOW 4): the options for this type, who approves, and the exact journal each would produce. */
import { FixPreview } from "@/components/ui";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant/journal";
import type { SuggestedFix } from "@/lib/clearline/merchant/suggest-fix";
import s from "@/components/control/control.module.css";

const APPROVAL: Record<string, string> = { none: "No approval needed", approver: "Needs an Approver", two_person: "Needs two people (four-eyes)" };

export function SuggestedFixPanel({ fix, currency, decimals, entryDate, postingEnabled, footer }: { fix: SuggestedFix; currency: string; decimals: number; entryDate: string | null; postingEnabled: boolean; /** Replaces the closing sentence where no approval form follows (the replay demo). */ footer?: string }) {
  return (
    <section className={s.section} aria-labelledby="fix" data-testid="suggested-fix">
      <h2 className={s.h2} id="fix">Suggested fix · {fix.label}</h2>
      {fix.safety ? <p className={s.small}>This is a safety alert. Clearline never offers a one-click fix for it.</p> : null}
      <ol className={s.small}>
        {fix.options.map((o) => (
          <li key={o.id} data-fix={o.id} data-recommended={o.recommended} data-available={o.available}>
            <strong>{o.label}</strong>{o.recommended ? " (suggested)" : ""} · {APPROVAL[o.approval]}{o.pendingSignOff ? " · posting rule awaiting accountant sign-off" : ""}
            <br />{o.sentence}{!o.available && o.blockedReason ? <><br /><em>Not available yet: {o.blockedReason}</em></> : null}
            {o.available && o.lines.length ? (
              <FixPreview title={o.label} currency={currency} decimals={decimals} entryDate={entryDate} postingEnabled={postingEnabled} pendingSignOff={o.pendingSignOff}
                lines={o.lines.map((l) => ({ side: l.side, account: MERCHANT_ACCOUNTS[l.account], amountMinor: l.amountMinor, onApproval: l.onApproval }))} />
            ) : null}
          </li>
        ))}
      </ol>
      <p className={s.small}>{footer ?? `Choosing a fix sends it for approval below; nothing is posted until it is approved${postingEnabled ? "" : ", and while ledger posting is off nothing is posted at all"}.`}</p>
    </section>
  );
}
