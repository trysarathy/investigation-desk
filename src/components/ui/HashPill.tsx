/** HashPill (master prompt v3 §8): hash or address with copy and explorer link, a token · network badge, and any
 * wrong-network / wrong-token / contract warning as words (never colour alone). */
import { HashLink } from "./Mono";
import type { HashKind } from "./logic";
import { hashPillModel, type HashPillInput } from "./safety";
import styles from "./safety.module.css";

export function HashPill(props: HashPillInput & { kind?: HashKind }) {
  const m = hashPillModel(props);
  return (
    <span className={styles.pill} data-tone={m.tone}>
      <HashLink value={props.value} network={props.network} kind={props.kind ?? "tx"} />
      {m.badge ? <span className={styles.badge}>{m.badge}</span> : null}
      {m.warnings.map((w) => (
        <span key={w} className={styles.warn}><span aria-hidden="true">!</span> {w}</span>
      ))}
    </span>
  );
}
