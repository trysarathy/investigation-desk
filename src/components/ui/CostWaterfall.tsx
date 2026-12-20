/**
 * The cost waterfall table (WOW 3). Reads waterfallModel; tabular, right-aligned, grouped numbers, signed residual.
 * W3 part 2 (v3 mockup "Where the money went"): each row also draws a bar on one scale (the largest of invoice,
 * expected and received) — invoice indigo, expected sky, received azure, a step's change as a short bar, the residual
 * hatched (exception colour when outside the band). The bars are decoration (aria-hidden); the numbers carry the meaning.
 */
import type { CSSProperties } from "react";
import styles from "./rail.module.css";
import { waterfallModel, type WaterfallInput } from "./waterfall";

/** "-12345.60" → "-12,345.60" (display only; the model's strings stay exact and ungrouped). */
export const grouped = (v: string): string => v.replace(/^([+-]?)(\d+)/, (_, sign: string, int: string) => sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ","));

const abs = (v: bigint) => (v < 0n ? -v : v);

export function CostWaterfall(props: WaterfallInput) {
  const m = waterfallModel(props);
  const expectedMinor = props.invoiceMinor + props.steps.reduce((a, s) => a + s.amountMinor, 0n);
  const scale = [props.invoiceMinor, expectedMinor, props.receivedMinor].map(abs).reduce((a, b) => (b > a ? b : a), 0n);
  // percent of the scale, at least 1 % for a non-zero amount so a small fee is still visible
  const pct = (v: bigint): number => (scale === 0n || v === 0n ? 0 : Math.max(1, Number((abs(v) * 1000n) / scale) / 10));
  const bar = (v: bigint, kind: string) => (
    <td className={styles.wfBarCell} aria-hidden="true">
      <span className={styles.wfTrack}><span className={styles.wfBar} data-bar={kind} style={{ "--wf-w": `${pct(v)}%` } as CSSProperties} /></span>
    </td>
  );
  return (
    <figure className={styles.wf}>
      <table className={styles.wfTable}>
        <caption className={styles.wfCaption}>How the invoice amount becomes the amount received ({props.currency})</caption>
        <thead><tr><th scope="col">Step</th><th scope="col" className={styles.wfBarCell}><span className={styles.srOnly}>Bar</span></th><th scope="col">Change</th><th scope="col">Amount</th></tr></thead>
        <tbody>
          {m.rows.filter((r) => r.kind !== "received").map((r, i) => (
            <tr key={i} data-kind={r.kind}>
              <th scope="row">{r.label}</th>
              {bar(i === 0 ? props.invoiceMinor : props.steps[i - 1].amountMinor, i === 0 ? "invoice" : "step")}
              <td className={styles.num}>{r.change ? grouped(r.change) : ""}</td>
              <td className={styles.num}>{grouped(r.running)}</td>
            </tr>
          ))}
          <tr data-kind="expected"><th scope="row">Expected</th>{bar(expectedMinor, "expected")}<td /><td className={styles.num}>{grouped(m.expected)}</td></tr>
          <tr data-kind="received"><th scope="row">Received</th>{bar(props.receivedMinor, "received")}<td /><td className={styles.num}>{grouped(m.rows[m.rows.length - 1].running)}</td></tr>
          <tr data-kind="residual" className={m.withinTolerance ? styles.wfInside : styles.wfOutside}>
            <th scope="row">{props.noTolerance ? "Difference (no tolerance)" : `Difference (${m.withinTolerance ? "inside" : "outside"} ${m.tolerance})`}</th>
            {bar(m.residualMinor, m.withinTolerance && !props.noTolerance ? "residual-in" : "residual-out")}<td /><td className={styles.num}>{grouped(m.residual)}</td>
          </tr>
        </tbody>
      </table>
      <figcaption className={styles.summary}>{m.sentence}</figcaption>
    </figure>
  );
}
