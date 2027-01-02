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
            {x.detail.map((d, i) => <p key={i} className={m.lineageDetail}>
              {i === 0 && (x.key === "chain" || x.key === "normalized") ? <FactLine step={x} line={d} /> : d}
            </p>)}
            {x.badge ? <p className={m.lineageBadge} data-testid={`lineage-${x.key}-badge`}>{x.badge}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

const Mono = ({ children }: { children: string }) => <span className={m.lineageMono}>{children}</span>;

/**
 * B408 (mockup 03, design source: `<span class="mono">9f3a…c21e</span> Tronscan ↗ · 41 confirmations · <b>Final</b>` and
 * `raw <span class="mono">2487600000</span> · decimals 6 · contract <span class="mono">TR7N…Lj6t</span>`): only the hash,
 * the base units and the contract are in the code font; the words around them stay in the text font, and the finality
 * word is bold. The text is unchanged, character for character; a line of another shape is shown as it is.
 */
function FactLine({ step, line }: { step: LineageStep; line: string }) {
  if (step.key === "chain") {
    const at = line.indexOf(" · ");
    if (at < 0) return <>{line}</>;
    const hash = line.slice(0, at), rest = line.slice(at);
    const f = / · (\d[\d,]* confirmations?) · (.+)$/.exec(rest);
    const tail = f ? <> · {f[1]} · <b className={m.lineageFinal}>{f[2]}</b></> : <>{rest}</>;
    return step.explorer && hash === step.explorer.hash ? <>
      <Mono>{hash}</Mono>{" "}
      <a className={m.lineageLink} href={step.explorer.href} target="_blank" rel="noopener noreferrer" data-testid={`lineage-${step.key}-explorer`}
        aria-label={`Open this transaction in ${step.explorer.label} (new tab)`}>{step.explorer.label} ↗</a>
      {tail}
    </> : <><Mono>{hash}</Mono>{tail}</>;
  }
  const n = /^raw (\S+) · decimals (\d+) · contract (\S+)$/.exec(line);
  return n ? <>raw <Mono>{n[1]}</Mono> · decimals {n[2]} · contract <Mono>{n[3]}</Mono></> : <>{line}</>;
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
