/** The cost waterfall table (WOW 3). Reads waterfallModel; tabular, right-aligned numbers, signed residual. */
import styles from "./rail.module.css";
import { waterfallModel, type WaterfallInput } from "./waterfall";

export function CostWaterfall(props: WaterfallInput) {
  const m = waterfallModel(props);
  return (
    <figure className={styles.wf}>
      <table className={styles.wfTable}>
        <caption className={styles.wfCaption}>How the invoice amount becomes the amount received ({props.currency})</caption>
        <thead><tr><th scope="col">Step</th><th scope="col">Change</th><th scope="col">Amount</th></tr></thead>
        <tbody>
          {m.rows.filter((r) => r.kind !== "received").map((r, i) => (
            <tr key={i} data-kind={r.kind}>
              <th scope="row">{r.label}</th>
              <td className={styles.num}>{r.change ?? ""}</td>
              <td className={styles.num}>{r.running}</td>
            </tr>
          ))}
          <tr data-kind="expected"><th scope="row">Expected</th><td /><td className={styles.num}>{m.expected}</td></tr>
          <tr data-kind="received"><th scope="row">Received</th><td /><td className={styles.num}>{m.rows[m.rows.length - 1].running}</td></tr>
          <tr data-kind="residual" className={m.withinTolerance ? styles.wfInside : styles.wfOutside}>
            <th scope="row">{props.noTolerance ? "Difference (no tolerance)" : `Difference (${m.withinTolerance ? "inside" : "outside"} ${m.tolerance})`}</th><td /><td className={styles.num}>{m.residual}</td>
          </tr>
        </tbody>
      </table>
      <figcaption className={styles.summary}>{m.sentence}</figcaption>
    </figure>
  );
}
