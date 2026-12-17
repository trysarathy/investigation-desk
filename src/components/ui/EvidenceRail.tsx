/**
 * The clear line (master prompt v3 §8, WOW 3): Invoice → Provider record → On-chain transfer → Settlement batch →
 * Bank credit. EvidenceRail is the full rail for the payment evidence view; MiniRail is the five-mark version for
 * table rows. Both read railModel (./rail), so words, glyphs and the summary are the same everywhere.
 */
import styles from "./rail.module.css";
import { railModel, type RailInput, type RailNode } from "./rail";

function Glyph({ glyph }: { glyph: RailNode["glyph"] }) {
  const p = { width: 14, height: 14, viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, "aria-hidden": true };
  if (glyph === "check") return <svg {...p}><path d="M3 7.5l2.5 2.5L11 4.5" /></svg>;
  if (glyph === "cross") return <svg {...p}><path d="M4 4l6 6M10 4l-6 6" /></svg>;
  if (glyph === "question") return <svg {...p}><path d="M5.2 5.2a1.9 1.9 0 113 1.6c-.8.5-1.2.9-1.2 1.7M7 10.6v.1" /></svg>;
  return null; // pending: the hollow ring itself is the mark
}

export function EvidenceRail({ nodes, showSummary = true }: { nodes: RailInput; showSummary?: boolean }) {
  const m = railModel(nodes);
  return (
    <div className={styles.rail}>
      <ol className={styles.full} role="img" aria-label={m.summary}>
        {m.nodes.map((n, i) => {
          const seg = m.segments[i];
          return (
            <li key={n.stage} className={styles.step} data-rail-node={n.state}>
              {seg && <span aria-hidden className={`${styles.line} ${seg.style === "dashed" ? styles["line-dashed"] : seg.style === "break" ? styles["line-break"] : ""}`} />}
              <span className={`${styles.node} ${styles[`n-${n.state}`]}`}><Glyph glyph={n.glyph} /></span>
              <span className={styles.label}>{n.label}</span>
              <span className={styles.words}>{n.words}</span>
            </li>
          );
        })}
      </ol>
      {showSummary && <p className={styles.summary}>{m.summary}</p>}
    </div>
  );
}

export function MiniRail({ nodes }: { nodes: RailInput }) {
  const m = railModel(nodes);
  return (
    <span className={`${styles.rail} ${styles.mini}`} role="img" aria-label={m.summary} title={m.summary}>
      {m.nodes.map((n) => <span key={n.stage} data-rail-node={n.state} className={`${styles.dot} ${styles[`d-${n.state}`]}`} />)}
    </span>
  );
}
