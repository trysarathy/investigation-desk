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
