import type { ReactNode } from "react";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import d from "@/components/merchant/developers.module.css";

/**
 * v4 M3b (mockup 07-developers-dark, B219): the API keys sit in their own card, like Webhook endpoints beside them.
 * The card header holds the title with the count of working keys, "Export CSV" and "+ Create key", so the button sits
 * with the keys it makes instead of next to the page's OpenAPI and API docs links.
 */
/** B286: createForm null (the sample company's read-only example) leaves the "+ Create key" button out. */
export function ApiKeysCard({ working, total, exportCsv, createForm, table }: { working: number; total: number; exportCsv: ReactNode; createForm: ReactNode | null; table: ReactNode }) {
  return (
    <section className={`${o.card} ${d.keys}`} aria-labelledby="keys-h" data-testid="api-keys-card">
      <div className={d.cardHead}>
        <h2 className={d.cardTitle} id="keys-h">API keys <span className={m.titleCount} data-testid="api-keys-count">{working}</span></h2>
        {total > 0 ? exportCsv : null}
        {createForm === null ? null : <details className={`${w.add} ${total > 0 ? "" : d.headEnd}`} data-testid="create-key">
          <summary className={s.button}>+ Create key</summary>
          <div className={w.addForm}>{createForm}</div>
        </details>}
      </div>
      {total === 0 ? <p className={o.empty}>No API key yet. Create one to let another system read your Clearline data.</p>
        : <div className={o.scroll} role="region" aria-label="API keys table" tabIndex={0}>{table}</div>}
    </section>
  );
}
