import type { Metadata } from "next";
import Link from "next/link";
import { can } from "@/server/authz";
import { merchantMember } from "@/server/merchant-page";
import { integrationsView } from "@/server/integrations";
import { connectCards } from "@/lib/clearline/merchant/connect-hub";
import type { SyncRow, Tone } from "@/lib/clearline/merchant/integrations-view";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import x from "@/components/merchant/exceptions-queue.module.css";
import { StaticTable, type StaticColumn } from "@/components/merchant/StaticTable";
import { Empty, whenIn } from "@/components/merchant/ui";
import { Mono } from "@/components/ui";

export const metadata: Metadata = { title: "Integrations" };

const TONE: Record<Tone, string> = { ok: x.matched, warn: x.review, bad: x.exception, neutral: x.neutral };
const Pill = ({ tone, children }: { tone: Tone; children: string }) => <span className={`${x.pill} ${TONE[tone]}`}><span className={x.dot} aria-hidden="true" />{children}</span>;
const none = <span className={s.muted}>–</span>;

const LOG: StaticColumn[] = [
  { id: "time", header: "Time", sortable: true },
  { id: "direction", header: "Direction", sortable: true },
  { id: "system", header: "System", sortable: true },
  { id: "what", header: "File or journal", sortable: true, hideable: false, rowHeader: true },
  { id: "result", header: "Result", sortable: true },
  { id: "detail", header: "Detail" },
  { id: "entity", header: "Entity", sortable: true, defaultHidden: true },
];
const logRow = (r: SyncRow) => ({
  key: r.id, testId: "sync-row",
  cells: { time: <span className={`${s.mono} ${s.muted}`}>{whenIn(r.at)}</span>, direction: r.direction, system: r.system, what: <a href={r.href}>{r.what}</a>, result: <Pill tone={r.tone}>{r.result}</Pill>, detail: <span className={s.muted}>{r.detail}</span>, entity: r.entityId ?? none },
  sort: { time: r.at, direction: r.direction, system: r.system, what: r.what, result: r.result, entity: r.entityId },
});

/**
 * v4 M3b (in the style of the Connectors table on 01-overview; there is no Integrations mockup): where data comes from,
 * the accounting systems, everything that came in or went out, and the page that changes each. Nothing is configured
 * here. Clearline reads wallets and files; it never holds keys or moves money.
 */
export default async function IntegrationsPage() {
  const { ctx } = await merchantMember();
  const v = await integrationsView(ctx);
  const setup = !!(process.env.DATABASE_PROVISIONING_URL || process.env.CLEARLINE_DB_FROM_NEON === "1");
  const mayExport = can(ctx.role, "merchant_export");
  // B251: the two tables' "Export CSV", a link at the right of the card's header like "Open Ledger connection" (Finance, an Approver or an Admin)
  const exportLink = (table: "sources" | "ledgers", first: boolean) => mayExport ? <a className={first ? o.r : o.r2} href={`/api/control/merchant/exports/integrations?table=${table}`} download data-testid={`export-integrations-${table}-csv`}>Export CSV</a> : null;
  const cards = connectCards((p) => can(ctx.role, p), { unscoped: ctx.entityScope === null, setup, offchain: ctx.role !== "auditor" });
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Accounting / Integrations</p>
      <div className={m.titleRow}><h1 className={s.title}>Integrations</h1></div>
      <p className={s.small}>Where Clearline&rsquo;s data comes from, and where your journals go. Clearline only reads: it never holds keys, signs a transaction or moves money.</p>

      <section className={`${o.card} ${o.wide}`} aria-labelledby="src-h">
        <h2 className={o.hd} id="src-h">Data sources {v.sources.length > 0 ? exportLink("sources", true) : null}</h2>
        <div className={o.scroll} tabIndex={0} role="region" aria-label="Data sources, scrolls sideways">
          <table className={o.table} data-testid="integration-sources">
            <thead><tr><th scope="col">Source</th><th scope="col">Type</th><th scope="col" className={o.num}>Wallets</th><th scope="col" className={o.num}>Last block or file</th><th scope="col" className={o.num}>Lag</th><th scope="col">Final after</th><th scope="col">Status</th></tr></thead>
            <tbody>{v.sources.map((r) => <tr key={r.key} data-testid={`source-${r.key}`}><th scope="row">{r.source}</th><td className={o.muted}>{r.type}</td><td className={o.num}><Mono>{r.wallets ?? "–"}</Mono></td><td className={o.num}><Mono>{r.lastBlock}</Mono></td><td className={o.num}><Mono>{r.lag}</Mono></td><td className={o.muted}>{r.depth}</td><td><Pill tone={r.tone}>{r.status}</Pill></td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className={`${o.card} ${o.wide}`} aria-labelledby="led-h">
        <h2 className={o.hd} id="led-h">Accounting systems <Link className={o.r} href="/control/merchant/ledger">Open Ledger connection</Link>{exportLink("ledgers", false)}</h2>
        <div className={o.scroll} tabIndex={0} role="region" aria-label="Accounting systems, scrolls sideways">
          <table className={o.table} data-testid="integration-ledgers">
            <thead><tr><th scope="col">System</th><th scope="col">Status</th><th scope="col">Organisation</th><th scope="col">Last access renewal</th><th scope="col">What it does</th></tr></thead>
            <tbody>{v.ledgers.map((r) => <tr key={r.provider} data-testid={`ledger-row-${r.provider}`}><th scope="row">{r.name}</th><td><Pill tone={r.tone}>{r.status}</Pill></td><td>{r.organisation ?? none}</td><td className={o.muted}>{r.at ? <Mono>{whenIn(r.at)}</Mono> : none}</td><td className={`${o.muted} ${o.words}`}>{r.note}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <div className={m.titleRow}>
        <h2 className={s.h2}>Sync log</h2>
        {/* B142: the same rows as the table below, entity scope applied; Finance, an Approver or an Admin */}
        {mayExport && v.log.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/sync-log" download data-testid="export-sync-log-csv">Export CSV</a> : null}
      </div>
      {v.log.length === 0 ? <Empty>Nothing has come in or gone out yet. Files you upload and journals sent to Xero are listed here.</Empty>
        : <StaticTable columns={LOG} rows={v.log.map(logRow)} label="Sync log" filterLabel="Search the sync log" columnsKey={`clearline:sync-log:columns:${ctx.orgId}:${ctx.userId}`} initialSort={{ id: "time", dir: "desc" }} pageSize={50} />}

      <section className={`${o.card} ${o.wide} ${o.after}`} aria-labelledby="set-h">
        <h2 className={o.hd} id="set-h">Change a connection</h2>
        <div className={o.scroll} tabIndex={0} role="region" aria-label="Change a connection, scrolls sideways">
          <table className={o.table}>
            <thead><tr><th scope="col">What</th><th scope="col">About</th><th scope="col">Who</th><th scope="col">Where</th></tr></thead>
            <tbody>{cards.map((c) => <tr key={c.id} data-testid={`connect-${c.id}`}><th scope="row">{c.title}</th><td className={`${o.muted} ${o.about}`}>{c.what}</td><td className={`${o.muted} ${o.who}`}>{c.who}</td><td><Link className={o.rowBtn} href={c.href} data-testid={`connect-open-${c.id}`}>{c.action}</Link></td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}
