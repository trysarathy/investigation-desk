import Link from "next/link";
import type { ReactNode } from "react";
import { TRIAL_URL, mailto } from "@/lib/site";

/** Button-styled link. `main` marks the page's primary call to action (used by keyboard tests). */
export function ButtonLink({ href, children, variant = "primary", external = false, main = false, onMidnight = false }: {
  href: string; children: ReactNode; variant?: "primary" | "secondary"; external?: boolean; main?: boolean; onMidnight?: boolean;
}) {
  const cls = "btn btn-" + variant + (onMidnight ? " btn-on-midnight" : "");
  const extra = main ? { "data-main-cta": "" } : {};
  if (external || href.startsWith("http") || href.startsWith("mailto:")) {
    const isHttp = href.startsWith("http");
    return (
      <a className={cls} href={href} {...(isHttp ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...extra}>
        {children}
        {isHttp && <span className="sr-only"> (opens in a new tab)</span>}
        <span aria-hidden="true">{isHttp ? "↗" : "→"}</span>
      </a>
    );
  }
  return <Link className={cls} href={href} {...extra}>{children}<span aria-hidden="true">→</span></Link>;
}

/** Inline external link with a screen-reader note. */
export function ExtLink({ href, children, className = "text-link" }: { href: string; children: ReactNode; className?: string }) {
  return <a className={className} href={href} target="_blank" rel="noopener noreferrer">{children}<span className="sr-only"> (opens in a new tab)</span> <span aria-hidden="true">↗</span></a>;
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

export type StageKind = "synthetic" | "illustrative" | "development" | "none";
const stageText: Record<StageKind, string> = {
  synthetic: "Working synthetic engine",
  illustrative: "Illustrative UI",
  development: "In development",
  none: "No third-party integration",
};
/** Honest stage label. Always text, never colour alone. */
export function Stage({ kind }: { kind: StageKind }) {
  return <span className={"stage stage-" + kind}><span className="stage-dot" aria-hidden="true" />{stageText[kind]}</span>;
}

export function PageHero({ eyebrow, title, children, actions, stages }: {
  eyebrow: string; title: ReactNode; children?: ReactNode; actions?: ReactNode; stages?: StageKind[];
}) {
  return (
    <section className="page-hero on-midnight">
      <div className="container">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="h1">{title}</h1>
        {children && <div className="lede">{children}</div>}
        {stages && <div className="stage-row" aria-label="Stage">{stages.map(s => <Stage key={s} kind={s} />)}</div>}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </section>
  );
}

export function Section({ id, eyebrow, title, intro, children, tone = "canvas" }: {
  id?: string; eyebrow?: string; title?: ReactNode; intro?: ReactNode; children?: ReactNode; tone?: "canvas" | "white" | "midnight";
}) {
  return (
    <section id={id} className={"section section-" + tone}>
      <div className="container">
        {(eyebrow || title || intro) && (
          <div className="section-head">
            {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
            {title && <h2 className="h2">{title}</h2>}
            {intro && <div className="section-intro">{intro}</div>}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}

/** Closing band used on most pages: sandbox + founder contact. */
export function ContactBand({ title = "Bring one payment that was hard to explain." }: { title?: string }) {
  return (
    <section className="section section-midnight contact-band" aria-labelledby="contact-band-title">
      <div className="container contact-band-grid">
        <div>
          <p className="eyebrow">Next step</p>
          <h2 id="contact-band-title" className="h2">{title}</h2>
          <p className="on-midnight-muted">Start with the five fictional cases. If the workflow looks relevant, email the founder about your team&rsquo;s process. No payment records are needed for a first conversation.</p>
        </div>
        <div className="actions">
          <ButtonLink href={TRIAL_URL}>Explore Clearline</ButtonLink>
          <ButtonLink href={mailto("A payment problem")} variant="secondary" onMidnight>Talk about a payment problem</ButtonLink>
        </div>
      </div>
    </section>
  );
}
