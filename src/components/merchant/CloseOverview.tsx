import type { ReactNode } from "react";
import { StatusBadge } from "@/components/ui";
import { IconCheck, IconCircleDash, IconClock, IconEye } from "@/components/ui/icons";
import { closePercents, closeSentence, monthName, type CloseProgress } from "./close-progress";
import c from "./close.module.css";

export type StepState = "done" | "todo" | "waiting" | "manual";
export interface CloseStep { label: string; href: string; state: StepState; detail?: string }

const STATE: Record<StepState, { word: string; cls: string; icon: () => ReactNode }> = {
  done: { word: "Done", cls: c.done, icon: () => <IconCheck /> },
  todo: { word: "To do", cls: c.todo, icon: () => <IconCircleDash /> },
  waiting: { word: "Waiting", cls: c.waiting, icon: () => <IconClock /> },
  manual: { word: "Check yourself", cls: c.manual, icon: () => <IconEye /> },
};

/** The month-end "Close" summary: one progress bar, one sentence, one primary action and the ordered close steps. */
export function CloseOverview({ progress: p, month, entityName, primary, secondary, steps }: {
  progress: CloseProgress; month: string; entityName: string;
  primary: { href: string; label: string; note?: string } | null; secondary: { href: string; label: string } | null; steps: CloseStep[];
}) {
  const pc = closePercents(p);
  const name = monthName(month);
  const bars = [
    { key: "matched", n: p.matched, pct: pc.matched, cls: c.matched },
    { key: "review", n: p.needsReview, pct: pc.needsReview, cls: c.review },
    { key: "blocked", n: p.blocked, pct: pc.blocked, cls: c.blocked },
  ].filter((b) => b.n > 0);
  const summary = `Matched ${p.matched} (${pc.matched}%), needs review ${p.needsReview} (${pc.needsReview}%), blocked ${p.blocked} (${pc.blocked}%) of ${p.total} payments`;
  return (
    <section className={c.close} aria-labelledby="close-h" data-testid="close-progress">
      <h2 className={c.h} id="close-h">Close {name} <span className={c.sub}>{entityName}</span></h2>
      <p className={c.sentence} data-testid="close-summary">{closeSentence(p, name)}</p>
      <div className={c.bar} role="img" aria-label={p.total ? summary : "No payments this month"}>
        {bars.map((b) => <span key={b.key} className={b.cls} style={{ flexGrow: b.n }} />)}
      </div>
      <ul className={c.legend} aria-label="Payments this month">
        <li><StatusBadge kind="matched" label={`Matched · ${p.matched} (${pc.matched}%)`} />{p.withDifference ? <span className={c.note}>incl. {p.withDifference} with a difference inside tolerance</span> : null}</li>
        <li><StatusBadge kind="needs_review" label={`Needs review · ${p.needsReview} (${pc.needsReview}%)`} /></li>
        <li><StatusBadge kind="exception" label={`Blocked · ${p.blocked} (${pc.blocked}%)`} /></li>
      </ul>
      {primary || secondary ? (
        <div className={c.actions}>
          {primary ? <a className={c.primary} href={primary.href} data-testid="close-primary">{primary.label}</a> : null}
          {secondary ? <a href={secondary.href}>{secondary.label}</a> : null}
          {primary?.note ? <p className={c.note}>{primary.note}</p> : null}
        </div>
      ) : null}
      <h3 className={c.h3} id="close-steps">Steps to close</h3>
      <ol className={c.steps} aria-labelledby="close-steps" data-testid="close-checklist">
        {steps.map((s) => {
          const st = STATE[s.state];
          return (
            <li key={s.label} className={c.step}>
              <span className={`${c.state} ${st.cls}`}>{st.icon()}<span>{st.word}</span></span>
              <span className={c.stepText}><a href={s.href}>{s.label}</a>{s.detail ? <span className={c.note}> {s.detail}</span> : null}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
