/** Suggested fix panel on the exception page (master prompt v3 §3 WOW 4): the options for this type, who approves, and the exact journal each would produce. */
import { FixPreview } from "@/components/ui";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant/journal";
import type { SuggestedFix } from "@/lib/clearline/merchant/suggest-fix";
import type { CustomerEmail } from "@/lib/clearline/merchant/customer-email";
import { CopyButton } from "@/components/ui/Mono";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";

const APPROVAL: Record<string, string> = { none: "No approval needed", approver: "Needs an Approver", two_person: "Needs two people (four-eyes)" };

export function SuggestedFixPanel({ fix, currency, decimals, entryDate, postingEnabled, footer, email }: { fix: SuggestedFix; currency: string; decimals: number; entryDate: string | null; postingEnabled: boolean; /** Replaces the closing sentence where no approval form follows (the replay demo). */ footer?: string; /** B254: the draft behind "Ask the customer"; copied by the person, never sent by Clearline. */ email?: CustomerEmail | null }) {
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
            {o.id === "ask_customer" && o.available && email ? (
              <details className={m.customerEmail} data-testid="customer-email">
                <summary>See the draft email</summary>
                <p>Subject: <span data-testid="customer-email-subject">{email.subject}</span> <CopyButton value={email.subject} label="Copy the subject" /></p>
                <pre className={m.pre} data-testid="customer-email-body" tabIndex={0} role="region" aria-label="Draft email to the customer">{email.body}</pre>
                <p>Copy the email <CopyButton value={email.body} label="Copy the email" /> · Fill in the blanks in brackets and send it from your own email. Clearline never sends it and keeps no copy.</p>
              </details>
            ) : null}
          </li>
        ))}
      </ol>
      <p className={s.small}>{footer ?? `Choosing a fix sends it for approval below; nothing is posted until it is approved${postingEnabled ? "" : ", and while ledger posting is off nothing is posted at all"}.`}</p>
    </section>
  );
}
