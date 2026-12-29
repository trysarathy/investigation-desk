import type { DepthRow } from "@/lib/clearline/merchant/wallets-view";
import o from "./overview.module.css";
import w from "./wallets.module.css";
import { ChainBadge } from "./chain-token";
import { Mono } from "@/components/ui";
import c from "@/components/control/control.module.css";

/**
 * The confirmation-depth card (mockup 06-wallets), shown on Wallets and in Settings: each reader's real finality rule.
 * `exportable` (the member may export: merchant_export) shows "Export CSV" with the same rows (B166).
 * `settingsLink` (on Wallets, not in Settings itself) links the card's header to Settings > Confirmation depths,
 * where the organisation's own depth is shown and raised, as mockup 06's "Settings › Chains" (B218).
 */
export const DEPTH_SETTINGS_HREF = "/control/merchant/settings?tab=depths";
export function DepthTable({ rows, exportable = false, settingsLink = false }: { rows: readonly DepthRow[]; exportable?: boolean; settingsLink?: boolean }) {
  return (
    <section className={o.card} aria-labelledby="depth-h">
      <h2 className={o.hd} id="depth-h">Confirmation depth{settingsLink ? <a className={o.r} href={DEPTH_SETTINGS_HREF} data-testid="depth-settings-link">Settings › Confirmation depths</a> : null}</h2>
      <div className={o.scroll} tabIndex={0} role="region" aria-label="Confirmation depth table, scrolls sideways">
        <table className={`${o.table} ${w.depth}`} data-testid="depth-table">
          <thead><tr><th scope="col">Chain</th><th scope="col">Minimum depth</th><th scope="col">Final at</th><th scope="col">Used for matching</th></tr></thead>
          <tbody>{rows.map((d) => <tr key={d.network}><td><ChainBadge network={d.network} /></td><td><Mono>{d.floor}</Mono></td><td className={w.final}>{d.final}</td><td>{d.enabled ? "Yes" : <span className={o.muted}>Not yet</span>}</td></tr>)}</tbody>
        </table>
      </div>
      {exportable && rows.length > 0 ? <div className={w.depthExport}><a className={`${c.button} ${c.buttonSecondary}`} href="/api/control/merchant/exports/depths" download aria-describedby="depth-h" data-testid="export-depths-csv">Export CSV</a></div> : null}
      <p className={w.note}>A transfer counts as final only when both hold. If a later read finds its block changed, the match is reopened for a person and the change is written to the audit log.</p>
    </section>
  );
}
