/** CompletenessMeter (master prompt v3 §10 screen 2). The bar is decoration; the list carries every count as a link. */
import { completenessModel, type CompletenessInput, type SegmentKey } from "./completeness";
import styles from "./completeness.module.css";

export function CompletenessMeter(props: CompletenessInput & { hrefs?: Partial<Record<SegmentKey, string>> }) {
  const m = completenessModel(props);
  return (
    <figure className={styles.meter} data-can-close={m.canClose}>
      <div className={styles.head}>
        <span className={styles.pct}>{m.percentClosed}</span>
        <span className={styles.of}>{m.closed.toLocaleString("en-US")} of {m.total.toLocaleString("en-US")} payments closed</span>
      </div>
      <div className={styles.bar} aria-hidden="true">
        {m.segments.filter((s) => s.count > 0).map((s) => <span key={s.key} className={styles[`s-${s.key}`]} style={{ width: `${s.share * 100}%` }} />)}
      </div>
      <ul className={styles.legend}>
        {m.segments.map((s) => {
          const href = props.hrefs?.[s.key];
          const body = <><span aria-hidden="true" className={`${styles.key} ${styles[`s-${s.key}`]}`} /> {s.label} <span className={styles.num}>{s.count.toLocaleString("en-US")}</span></>;
          return <li key={s.key}>{href ? <a href={href} className={styles.link}>{body}</a> : body}</li>;
        })}
      </ul>
      <figcaption className={styles.sentence}>{m.sentence}</figcaption>
    </figure>
  );
}
