import { StatusBadge, type StatusKind } from "@/components/ui";
import type { TimelineState, TimelineStep } from "@/lib/clearline/merchant/payment-timeline";
import m from "./merchant.module.css";

/** The payment's five steps, left to right (top to bottom on a phone): colour + icon + word, never colour alone. */
const BADGE: Record<TimelineState, { kind: StatusKind; word: string; cls: string }> = {
  done: { kind: "matched", word: "Done", cls: m.tlDone },
  review: { kind: "needs_review", word: "Needs review", cls: m.tlReview },
  exception: { kind: "exception", word: "Exception", cls: m.tlException },
  not_yet: { kind: "awaiting_evidence", word: "Not yet", cls: m.tlNotYet },
};

export function PaymentTimeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className={m.tl} data-testid="payment-timeline">
      {steps.map((x) => {
        const b = BADGE[x.state];
        return (
          <li key={x.key} className={`${m.tlStep} ${b.cls}`} data-testid={`timeline-${x.key}`} data-state={x.state}>
            <span className={m.tlTitle}>{x.title}</span>
            <StatusBadge kind={b.kind} label={b.word} wrap />
            {x.why ? <span className={m.tlWhy}>{x.why}</span> : null}
            {x.fact ? <span className={x.why ? m.tlFactMuted : m.tlFact}>{x.fact}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
