import { rawEventJson, type LineageStep, type RawEventTransfer } from "@/lib/clearline/merchant/lineage";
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
            {x.detail.map((d, i) => <p key={i} className={i === 0 && (x.key === "chain" || x.key === "normalized") ? `${m.lineageDetail} ${m.lineageMono}` : m.lineageDetail}>
              {i === 0 && x.explorer && d.startsWith(x.explorer.hash) ? <>
                {x.explorer.hash}{" "}
                <a className={m.lineageLink} href={x.explorer.href} target="_blank" rel="noopener noreferrer" data-testid={`lineage-${x.key}-explorer`}
                  aria-label={`Open this transaction in ${x.explorer.label} (new tab)`}>{x.explorer.label} ↗</a>
                {d.slice(x.explorer.hash.length)}
              </> : d}
            </p>)}
            {x.badge ? <p className={m.lineageBadge} data-testid={`lineage-${x.key}-badge`}>{x.badge}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * B230 (mockup 03 "RAW EVENT"): the stored Transfer event under the lineage, in full, in a box that wraps rather than scrolls sideways.
 * B311: one block per JSON line with a hanging indent, so a long hash or address starts beside its key and wraps under
 * it, never back at the box's left edge. The text (and a copy of it) is still exactly the JSON.
 */
export function TxRawEvent({ transfer }: { transfer: RawEventTransfer }) {
  return (
    <section aria-labelledby="tx-raw-event-h" data-testid="tx-raw-event">
      <h3 className={m.rawEventH} id="tx-raw-event-h">Raw event</h3>
      <pre className={m.rawEvent} data-testid="tx-raw-event-json">
        {rawEventJson(transfer).split("\n").map((line, i, all) => <span key={i} className={m.rawLine}>{line}{i < all.length - 1 ? "\n" : ""}</span>)}
      </pre>
    </section>
  );
}
