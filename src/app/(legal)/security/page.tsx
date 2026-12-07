import type { Metadata } from "next";
import { PRIVACY_PATH, TERMS_PATH } from "@/lib/clearline/legal";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { IconAlert } from "@/components/ui/icons";
import { ProductMark } from "@/components/control/member-status";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import l from "@/components/legal/legal.module.css";

// Public page (no session, no database); rendered per request so the CSP nonce and the theme cookie apply.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Security · Clearline",
  description: "How Clearline protects your workspace today, what is not in place yet, and how to report a vulnerability.",
  robots: { index: false, follow: false },
};

/** Where to report a vulnerability (the same address the Privacy Policy gives). */
export const SECURITY_CONTACT = "aashmiin@gmail.com";

/**
 * Platform plan E4: the public security page. Every statement is backed by code and tests in the repository
 * (docs/SECURITY.md maps each one to its source); the "Not in place yet" list is kept as honest as the rest. Change
 * docs/SECURITY.md and this page together.
 */
export default function SecurityPage() {
  return (
    <div className={s.root}>
      <a className={l.skip} href="#main">Skip to content</a>
      <header className={x.bar}>
        <div className={x.barInner}>
          <div className={x.barLeft}>
            <ProductMark className={x.mark} />
            <p className={x.product}><span>Clearline<span className={x.barSub}>Security</span></span></p>
          </div>
          <div className={x.barRight}><ThemeToggle /></div>
        </div>
      </header>
      <main className={l.page} id="main">
        <div className={`${x.callout} ${x.calloutWarn}`} data-testid="security-pilot-notice">
          <IconAlert />
          <p><strong>Clearline is a pilot.</strong> Upload only sample or anonymised data until a data agreement is signed with your organisation. Clearline holds no security certification or audit report yet: see “Not in place yet”.</p>
        </div>
        <h1 className={l.title}>Security</h1>
        <div className={l.body}>
          <h2>Signing in</h2>
          <ul>
            <li>Admins and Approvers must use a second factor (an authenticator app or a passkey). An Admin can require it for everyone in the organisation.</li>
            <li>Turning a second factor off, adding a passkey or changing the organisation’s policy needs a fresh sign-in check from the last 10 minutes.</li>
            <li>Repeated failed sign-ins are limited per account and per address.</li>
            <li>A session ends after 8 hours at most. Its cookie cannot be read by scripts, is sent only to Clearline (SameSite=Strict) and only over HTTPS.</li>
            <li>Every request that changes something must come from Clearline’s own web address; others are refused.</li>
          </ul>

          <h2>Who can see and do what</h2>
          <ul>
            <li>Each organisation’s data is kept apart by the database itself (row-level security), not only by the application.</li>
            <li>Roles are checked on the server for every request. Auditors can read but never change anything.</li>
            <li>Approvals need two people: the person who prepared a change cannot approve it.</li>
          </ul>

          <h2>Your data</h2>
          <ul>
            <li>Traffic is encrypted in transit (HTTPS).</li>
            <li>Wallet addresses and customer references are encrypted by Clearline itself, with a key for each organisation, on top of the database’s own encryption.</li>
            <li>The sign-in tokens for a connected accounting system (Xero, QuickBooks) are stored encrypted.</li>
            <li>Hosting: the application runs on Vercel; the database is Neon PostgreSQL in Singapore. See the <a href={PRIVACY_PATH}>Privacy Policy (draft)</a> for every provider.</li>
          </ul>

          <h2>A record you can check</h2>
          <ul>
            <li>Every action in a workspace (uploads, approvals, settings changes) is written to an audit log in which each entry carries the hash of the one before, so a changed or missing entry shows.</li>
            <li>Evidence and month-end packs are signed, so anyone can check that a pack has not been changed since Clearline produced it.</li>
          </ul>

          <h2>Not in place yet</h2>
          <ul data-testid="security-not-yet">
            <li>No SOC 2 report and no ISO 27001 certificate. Work towards SOC 2 readiness has started; no auditor has been engaged.</li>
            <li>No independent penetration test so far. Our checks are our own: automated tests and a self-assessment against OWASP ASVS Level 2.</li>
            <li>No single sign-on (SAML or OpenID Connect) yet.</li>
            <li>No bug bounty programme.</li>
          </ul>

          <h2>Report a vulnerability</h2>
          <p>Email <a href={`mailto:${SECURITY_CONTACT}`}>{SECURITY_CONTACT}</a> with what you found, how to reproduce it and what it affects. Please use your own account or a sample workspace, do not access or change other people’s data, and give us a fair chance to fix the problem before you tell anyone else. We will reply, keep you updated and say when it is fixed.</p>
        </div>
        <nav className={l.foot} aria-label="Other documents">
          <a href={PRIVACY_PATH}>Privacy Policy (draft)</a>
          <span aria-hidden="true"> · </span>
          <a href={TERMS_PATH}>Terms of Use (draft)</a>
          <span aria-hidden="true"> · </span>
          <a href="/control/sign-in">Sign in to Clearline</a>
        </nav>
      </main>
    </div>
  );
}
