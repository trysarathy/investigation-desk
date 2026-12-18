/** SafetyAlert (master prompt v3 §3, §5.2): a calm, evidenced alert. Never resolved automatically. */
import { useId } from "react";
import { safetyAlertModel, type SafetyAlertInput } from "./safety";
import styles from "./safety.module.css";

export function SafetyAlert(props: SafetyAlertInput) {
  const m = safetyAlertModel(props);
  const id = useId();
  return (
    <section className={styles.alert} data-kind={props.kind} aria-labelledby={id}>
      <h4 id={id} className={styles.title}><span aria-hidden="true" className={styles.icon}>!</span> {m.title}</h4>
      <p className={styles.sentence}>{m.sentence}</p>
      {m.evidence.length ? (
        <dl className={styles.evidence}>
          {m.evidence.map((e) => (
            <div key={e.label + e.value}><dt>{e.label}</dt><dd className={styles.mono}>{e.value}</dd></div>
          ))}
        </dl>
      ) : null}
      <p className={styles.next}><strong>What to do:</strong> {m.nextStep}</p>
      {m.note ? <p className={styles.note}>{m.note}</p> : null}
      <p className={styles.note}>Clearline never resolves this automatically.</p>
    </section>
  );
}
