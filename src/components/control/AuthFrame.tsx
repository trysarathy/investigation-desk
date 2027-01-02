import type { ReactNode } from "react";
import "@fontsource/instrument-serif/400.css";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { IconChain, IconLock, IconLog } from "./auth-icons";
import { ProductMark } from "./member-status";
import x from "./screens.module.css";

/** The public website the signed-out screens lead back to. */
export const WEBSITE_URL = "https://clearlineconnect.org";

/**
 * B399 (mockup 08-login: "© 2026 Clearline · Privacy · Terms · Security" under the panel's facts): the website's own
 * Privacy and Security pages (both answer 200 on clearlineconnect.org, checked 2 Jan 2027). There is no Terms page
 * yet, so no Terms link: a link to a missing page would be a dead end.
 */
export const LEGAL_LINKS = [{ label: "Privacy", href: `${WEBSITE_URL}/privacy` }, { label: "Security", href: `${WEBSITE_URL}/security` }] as const;

/**
 * v4 M3b (approved mockup 08-login): the frame of the signed-out screens (sign-in, sign-up, the second step, password
 * reset, e-mail verification, invitation). A panel says what Clearline is; the form sits beside it. On a phone the
 * panel is a short band above the form. The environment notice (the pilot banner) stays above both, in the Control root
 * layout, word for word. Every line in the panel must be true of the product today (docs/DECISIONS.md, B75).
 * Website v3 (approved 22 Dec 2026): the panel is the website's black with its Instrument Serif headline and amber
 * accent, so a visitor coming from clearlineconnect.org lands on the same look; inside the workspace stays navy.
 */
export function AuthFrame({ title, lede, children, foot, otp }: { title: string; lede?: ReactNode; children: ReactNode; foot?: ReactNode; otp?: boolean }) {
  return (
    <div className={x.auth}>
      <aside className={x.authPanel} aria-label="About Clearline" data-testid="auth-panel">
        <div className={x.authTop}>
          <p className={x.product}><ProductMark className={x.mark} />Clearline</p>
          <a className={x.authBack} href={WEBSITE_URL} data-testid="auth-website-link"><span aria-hidden="true">←</span> Back to clearlineconnect.org</a>
        </div>
        <div className={x.authPitch}>
          <p className={x.authHeadline}>Every stablecoin payment, <em>accounted for.</em></p>
          <p className={x.authSub}>Match every onchain payment to its invoice, explain every difference and prepare the entries for your books.</p>
          <ul className={x.authFacts}>
            <li><IconLock />Read-only by design. Clearline never holds keys or moves funds.</li>
            <li><IconLog />Decisions, approvals and exports are kept in a tamper-evident audit log.</li>
            <li><IconChain />Reads USDC and USDT on Ethereum, and USDT on Tron.</li>
          </ul>
          <p className={x.authLegal} data-testid="auth-legal">
            © {new Date().getUTCFullYear()} Clearline{LEGAL_LINKS.map((l) => <span key={l.label}> · <a href={l.href}>{l.label}</a></span>)}
          </p>
        </div>
      </aside>
      <main className={x.authMain} id="main">
        <div className={x.authTheme}><ThemeToggle /></div>
        <div className={x.authForm}>
          <h1>{title}</h1>
          {lede ? <p className={x.authLede}>{lede}</p> : null}
          <div className={`${x.authBody} ${otp ? x.otp : ""}`}>{children}</div>
          {foot ? <div className={x.authFoot}>{foot}</div> : null}
        </div>
      </main>
    </div>
  );
}
