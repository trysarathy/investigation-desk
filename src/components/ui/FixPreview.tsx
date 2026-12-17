/** FixPreview (master prompt v3 §3 WOW 4): journal lines for a suggested fix, totals, balance and posting state. */
import { fixPreviewModel, type FixPreviewInput } from "./fix-preview";
import styles from "./rail.module.css";

export function FixPreview(props: FixPreviewInput) {
  const m = fixPreviewModel(props);
  return (
    <figure className={styles.wf} data-balanced={m.balanced}>
      {m.rows.length ? <table className={styles.wfTable}>
        <caption className={styles.wfCaption}>
          {props.title}{props.entryDate ? ` · entry date ${props.entryDate}` : ""} ({props.currency}){m.pendingSignOff ? " · posting rule awaiting accountant sign-off" : ""}
        </caption>
        <thead><tr><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
        <tbody>
          {m.rows.map((r, i) => (
            <tr key={i}>
              <th scope="row">{r.account}{r.note ? <><br /><span className={styles.words}>{r.note}</span></> : null}</th>
              <td className={styles.num}>{r.debit}</td>
              <td className={styles.num}>{r.credit}</td>
            </tr>
          ))}
          {m.rows.length ? (
            <tr className={m.balanced ? styles.wfInside : styles.wfOutside}><th scope="row">Total</th><td className={styles.num}>{m.debitTotal}</td><td className={styles.num}>{m.creditTotal}</td></tr>
          ) : null}
        </tbody>
      </table> : <p className={styles.wfCaption}>{props.title} ({props.currency})</p>}
      <figcaption className={styles.summary}>{m.balanceSentence} {m.postingSentence}</figcaption>
    </figure>
  );
}
