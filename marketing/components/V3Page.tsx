import type { ReactNode } from "react";

/** Website v3 inner-page head: mono eyebrow, serif headline (italic amber phrase in <em>), muted lede, actions. */
export function PageHead({ eyebrow, title, children, actions }: { eyebrow: string; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="p3-head">
      <div className="v3-wrap">
        <p className="v3-eyebrow">{eyebrow}</p>
        <h1 className="v3-serif">{title}</h1>
        {children && <div className="p3-lede">{children}</div>}
        {actions && <div className="p3-actions">{actions}</div>}
      </div>
    </div>
  );
}

/** Numbered hairline rows, as the mockup's security list. `gap` marks rows that describe something not built yet. */
export function Rows({ rows, heading = "h3", gap = false }: { rows: [string, ReactNode][]; heading?: "h2" | "h3"; gap?: boolean }) {
  const H = heading;
  return (
    <ol className={"p3-rows" + (gap ? " is-gap" : "")}>
      {rows.map(([t, d], i) => (
        <li className="p3-row" key={t}>
          <span className="p3-n" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
          <div><H>{t}</H><p>{d}</p></div>
        </li>
      ))}
    </ol>
  );
}

export const Arrow = () => <span className="p3-arrow" aria-hidden="true">→</span>;

/**
 * A retired v2 page (website v3, 22 Dec 2026). The site is a static export, so a server redirect is not
 * available: the page sends the visitor on with a meta refresh, says where it went, and is not indexed.
 */
export function Moved({ to, label, children }: { to: string; label: string; children: ReactNode }) {
  return (
    <main id="main" className="v3-page v3-dark">
      <meta httpEquiv="refresh" content={"0; url=" + to} />
      <PageHead eyebrow="Moved" title={<>This page has <em>moved.</em></>}
        actions={<a className="v3-btn v3-btn-amber" href={to} data-cta="main">{label} <Arrow /></a>}>
        <p>{children}</p>
      </PageHead>
    </main>
  );
}

/** Metadata for a retired page: not indexed, canonical points at where it went. */
export const movedMeta = (title: string, to: string) => ({
  title,
  description: "This page of the Clearline website has moved.",
  robots: { index: false, follow: true },
  alternates: { canonical: to },
});
