import type { ReactNode } from "react";
import { POLICY_VERSION, PRIVACY_PATH, TERMS_PATH } from "@/lib/clearline/legal";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { IconAlert } from "@/components/ui/icons";
import { ProductMark } from "@/components/control/member-status";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import l from "./legal.module.css";

/** The words every draft page and its title carry. */
export const DRAFT_LABEL = "Draft, pending legal review";

/**
 * v1/self-serve part 4: the frame of the public Terms of Use and Privacy Policy (/terms, /privacy). The Control header
 * band and theme toggle, a draft notice at the very top, the policy version, the text, then links to the other page
 * and to sign-in. Public: it reads no session and no database.
 */
export function LegalDocument({ title, other, children }: { title: string; other: "terms" | "privacy"; children: ReactNode }) {
  return (
    <div className={s.root}>
      <a className={l.skip} href="#main">Skip to content</a>
      <header className={x.bar}>
        <div className={x.barInner}>
          <div className={x.barLeft}>
            <ProductMark className={x.mark} />
            <p className={x.product}><span>Clearline<span className={x.barSub}>{title} ({DRAFT_LABEL.toLowerCase()})</span></span></p>
          </div>
          <div className={x.barRight}><ThemeToggle /></div>
        </div>
      </header>
      <main className={l.page} id="main">
        <div className={`${x.callout} ${x.calloutWarn}`} data-testid="legal-draft-notice">
          <IconAlert />
          <p><strong>{DRAFT_LABEL}.</strong> This text has not yet been reviewed by a lawyer and may change. Clearline is a pilot. Items marked “[to be completed]” are still to be filled in.</p>
        </div>
        <h1 className={l.title}>{title}</h1>
        <p className={l.meta}>Version <span className={l.mono} data-testid="policy-version">{POLICY_VERSION}</span> · {DRAFT_LABEL}</p>
        <div className={l.body}>{children}</div>
        <nav className={l.foot} aria-label="Other documents">
          {other === "privacy" ? <a href={PRIVACY_PATH}>Privacy Policy (draft)</a> : <a href={TERMS_PATH}>Terms of Use (draft)</a>}
          <span aria-hidden="true"> · </span>
          <a href="/control/sign-in">Sign in to Clearline</a>
        </nav>
      </main>
    </div>
  );
}

/** A clearly marked gap the founder must fill in before the text is final. */
export function ToComplete({ children }: { children: ReactNode }) {
  return <mark className={l.todo}>[{children}: to be completed]</mark>;
}
