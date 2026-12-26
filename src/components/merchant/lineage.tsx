import type { LineageStep } from "@/lib/clearline/merchant/lineage";
import m from "./merchant.module.css";

const STATE_WORDS = { done: "done", waiting: "waiting", not_started: "not started" } as const;

/** v4 M3b (03-transaction-detail-dark): the vertical lineage Chain event → Normalized transfer → Match → Journal entry → Xero sync. */
export function TxLineage({ steps }: { steps: LineageStep[] }) {
  return (
    <ol className={m.lineage} data-testid="tx-lineage" aria-label="Lineage of this payment">
      {steps.map((x) => (
        <li key={x.key} className={m.lineageStep} data-state={x.state} data-testid={`lineage-${x.key}`}>
          <span className={m.lineageDot} aria-hidden="true">{x.state === "done" ? "✓" : ""}</span>
          <div>
            <p className={m.lineageTitle}>{x.title} <span className="sr-only">({STATE_WORDS[x.state]})</span></p>
            <p className={m.lineageLine}>{x.line}</p>
            {x.detail.map((d, i) => <p key={i} className={i === 0 && (x.key === "chain" || x.key === "normalized") ? `${m.lineageDetail} ${m.lineageMono}` : m.lineageDetail}>{d}</p>)}
            {x.badge ? <p className={m.lineageBadge} data-testid={`lineage-${x.key}-badge`}>{x.badge}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
