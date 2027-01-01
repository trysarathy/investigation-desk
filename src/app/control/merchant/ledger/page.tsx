import type { Metadata } from "next";
import { can } from "@/server/authz";
import { monthEnd } from "@/server/merchant";
import { merchantMember } from "@/server/merchant-page";
import { LEDGER_ACCOUNTS, ledgerAccountMap, listLedgerConnections, listLedgerDrafts, postingRulesSigned } from "@/server/ledger-connect";
import { ledgerEnv } from "@/lib/accounting/connect/providers";
import s from "@/components/control/control.module.css";
import { Chip, Empty, one } from "@/components/merchant/ui";
import { Mono } from "@/components/ui";
import g from "@/components/merchant/screens-g2.module.css";
import { EntityMonthForm, pickEntityMonth } from "@/components/merchant/EntityMonth";
import { AccountMapForm, ChooseTenantForm, ConnectButton, DisconnectButton, DraftJournalButton, PostToXeroButton, ReadInvoicesForm, RetryReversalButton, ReverseInXeroForm } from "@/components/merchant/ledger-forms";
import { countLedgerPostings, ledgerPostingsFor, listLedgerPostings, POSTING_LOG_LIMIT, xeroChartOfAccounts, xeroPostingEnabled } from "@/server/ledger-posting";
import { reversalStates } from "@/server/ledger-reversal";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant";
import { FiatAmount } from "@/components/merchant/FiatAmount";
import m from "@/components/merchant/merchant.module.css";
import { POSTING_STATUS as POST_STATUS } from "@/lib/clearline/merchant/ledger-postings-view";
import { ledgerPreviewFiles } from "@/lib/clearline/merchant/ledger-preview-files";
import { StaticTable } from "@/components/merchant/StaticTable";

export const metadata: Metadata = { title: "Ledger" };
export const dynamic = "force-dynamic";

const NAME: Record<string, string> = { xero: "Xero", qbo: "QuickBooks Online" };
// docs/POSTING_RULES.md §0.2 (approved 2026-12-08): the names the rules use, and what Xero needs of each account
const LABEL: Record<string, string> = { provider_clearing: "Stablecoin Clearing", payment_shortfall_expense: "Underpayment write-off", payment_processing_fees: "Provider Fees", requote_rate_difference: "Re-quote / rate difference" };
const HINT: Record<string, string> = {
  provider_clearing: "Payments are applied from this account, so in Xero it must take payments: a bank account, or an account with \"Enable payments to this account\" ticked.",
  accounts_receivable: "Not used when posting: Xero updates receivable itself when a payment is applied to the invoice. Used by the draft journal and the export file.",
  unrealised_fx: "Period-end revaluation only. No FX journal is posted with a payment (Xero converts nothing: the currencies must match).",
};
const STATUS: Record<string, { label: string; tone: "ok" | "amber" | "warn" | "plain" }> = {
  active: { label: "Connected", tone: "ok" }, choose_tenant: { label: "Choose the organisation", tone: "amber" },
  needs_reconnect: { label: "Reconnect needed", tone: "warn" }, disconnected: { label: "Disconnected", tone: "plain" },
};

/** B167: the export files the screen points to ("use the accounting export file"), for the entity and month shown. Files only. */
function PreviewFiles({ entity, month }: { entity: string; month: string }) {
  return <div data-testid="ledger-preview-files"><p className={s.small}>To take the journals below into your ledger by hand, download a file (nothing is posted):</p>
    <ul className={`${s.small} ${g.downloadList}`}>{ledgerPreviewFiles(entity, month).map((f) => <li key={f.id}><a href={f.href} download data-testid={`ledger-file-${f.id}`}>{f.label}</a>: {f.note}</li>)}</ul></div>;
}

/**
 * v1 phase 2.3: the organisation's ledger connections. Connect (Admin), reconnect when access expired or was revoked,
 * choose the Xero organisation, read invoices into an upload for confirmation, map accounts (to the Xero chart), post
 * approved reconciliations to Xero with a posting log and Retry (feat/xero-part2), or write a journal proposal as a
 * DRAFT. Nothing is sent until the posting rules are signed. Never shows a token. Posting is off unless the operator
 * sets CLEARLINE_XERO_POSTING=1 (fix/xero-preview-only): off, the posting section is a preview with no button, and
 * the draft journal section has no button either (fix/xero-draft-journal-gated).
 */
export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const sp = await searchParams;
  const env = ledgerEnv();
  const conns = await listLedgerConnections(ctx);
  const live = conns.filter((c) => c.status !== "disconnected");
  const drafts = await listLedgerDrafts(ctx);
  const signed = await postingRulesSigned(ctx.orgId, ctx.userId);
  const mayConnect = can(ctx.role, "ledger_connect"), mayRead = can(ctx.role, "merchant_upload"), mayPrepare = can(ctx.role, "accounting_prepare"), mayDecide = can(ctx.role, "decide_approval");
  const pick = pickEntityMonth(shell.entities, one(sp.entity), one(sp.month));
  const xero = live.find((c) => c.provider === "xero" && c.status === "active");
  const postingOn = xeroPostingEnabled();
  const me = pick && mayPrepare && (xero || !postingOn) ? await monthEnd(ctx, pick.entity.id, pick.month) : null;
  const proposals = me ? me.journals.filter((j) => j.status === "proposed" || j.status === "approved") : [];
  const maps = Object.fromEntries(await Promise.all(live.filter((c) => c.status === "active").map(async (c) => [c.id, await ledgerAccountMap(ctx, c.id)] as const)));
  const accounts = Object.entries(LEDGER_ACCOUNTS).map(([key, label]) => ({ key, label: LABEL[key] ?? label, hint: HINT[key] }));
  const chart = xero && mayPrepare ? await xeroChartOfAccounts(ctx, xero.id) : null;
  const postings = await listLedgerPostings(ctx);
  const postingsTotal = postings.length >= POSTING_LOG_LIMIT ? await countLedgerPostings(ctx) : postings.length; // B384
  const reversals = await reversalStates(ctx, postings.map((x) => x.id));
  // B376: the listed journals' own postings, however old (the log above stops at the newest POSTING_LOG_LIMIT)
  const listed = xero && mayPrepare ? await ledgerPostingsFor(ctx, xero.id, proposals.map((j) => j.id)) : [];
  const postingOf = (id: string) => listed.find((x) => x.proposalId === id);
  return (
    <>
      <h1 className={s.title}>Ledger</h1>
      <p className={s.lede}>Connect your Xero or QuickBooks Online organisation to read sales invoices and payments. {postingOn ? "Once the posting rules are signed, Finance can post approved reconciliations to Xero: payments against the matched invoices, and one manual journal for fees, write-offs, overpayments and rounding, written to Xero as a draft for you to review and post there." : "Posting to Xero is turned off on this server: below is a preview of what would be posted."} Clearline never moves money.</p>
      {env ? <div className={s.warnBox} role="note" data-testid="ledger-env"><strong>{env === "standin" ? "Local stand-in ledgers (fictional data)." : "Sandbox only: a Xero Demo Company or a QuickBooks sandbox company."}</strong> No live ledger can be connected in this build.</div>
        : <div className={s.warnBox} role="note" data-testid="ledger-off"><strong>Ledger connections are off on this server.</strong> Use the accounting export file instead.</div>}
      {one(sp.failed) ? <p role="alert" className={`${s.result} ${s.resultError}`}>The ledger was not connected. Start again below.</p> : null}

      <section className={s.section} aria-labelledby="connections">
        <h2 className={s.h2} id="connections">Connections</h2>
        {live.length === 0 ? <Empty>No ledger is connected.</Empty> : live.map((c) => (
          <article className={s.panel} key={c.id} data-testid={`ledger-${c.provider}`}>
            <h3 className={s.h3}>{NAME[c.provider]} <Chip tone={STATUS[c.status].tone} testId={`ledger-status-${c.provider}`}>{STATUS[c.status].label}</Chip> {c.env === "standin" ? <Chip tone="amber">Stand-in</Chip> : <Chip tone="amber">Sandbox</Chip>}</h3>
            {c.tenantName ? <p className={s.small}>Organisation: {c.tenantName}{c.baseCurrency ? <> · base currency <Mono>{c.baseCurrency}</Mono></> : null}{c.status === "active" ? <> · timezone <span data-testid={`ledger-timezone-${c.provider}`}>{c.orgTimezone ? <Mono>{c.orgTimezone}</Mono> : "unknown (nothing will post until it is known)"}</span></> : null}</p> : null}
            {c.status === "active" ? <p className={s.small}>Access renews automatically before it expires{c.refreshExpiresAt ? `; reconnect before ${c.refreshExpiresAt.slice(0, 10)}` : ""}.</p> : null}
            {c.status === "needs_reconnect" ? <p role="alert" className={`${s.result} ${s.resultError}`}>{c.reconnectReason ?? "The ledger no longer accepts this connection."}</p> : null}
            {c.status === "needs_reconnect" && mayConnect ? <ConnectButton provider={c.provider} reconnect /> : null}
            {c.status === "needs_reconnect" && !mayConnect ? <p className={s.small}>An Admin reconnects the ledger.</p> : null}
            {c.status === "choose_tenant" && mayConnect ? <ChooseTenantForm connectionId={c.id} choices={c.tenantChoices} /> : null}
            {c.status === "active" && mayRead ? <ReadInvoicesForm connectionId={c.id} entities={shell.entities.map((e) => ({ id: e.id, name: e.name }))} /> : null}
            {c.status === "active" && mayPrepare && c.draftsSupported ? <details open={!Object.keys(maps[c.id] ?? {}).length} data-testid="account-mapping"><summary>Account mapping: Clearline&apos;s accounts → this organisation&apos;s Xero accounts</summary>
              {c.id === xero?.id && !chart ? <p className={s.small}>Xero&apos;s chart of accounts could not be read just now; type the account codes instead.</p> : null}
              <AccountMapForm connectionId={c.id} accounts={accounts} current={maps[c.id] ?? {}} chart={c.id === xero?.id ? chart : null} /></details> : null}
            {c.status === "active" && !c.draftsSupported ? <p className={s.small}>QuickBooks Online has no draft journals, so Clearline writes no journals there; use the accounting export file.</p> : null}
            {mayConnect ? <DisconnectButton connectionId={c.id} provider={c.provider} /> : null}
          </article>
        ))}
        {mayConnect && env ? (["xero", "qbo"] as const).filter((p) => !live.some((c) => c.provider === p)).map((p) => <ConnectButton key={p} provider={p} />) : null}
        {!mayConnect ? <p className={s.small}>An Admin connects and disconnects ledgers.</p> : null}
      </section>

      <section className={s.section} aria-labelledby="post">
        <h2 className={s.h2} id="post">{postingOn ? "Post to Xero" : "Posting preview"}</h2>
        {postingOn ? <div className={s.warnBox} role="note" data-testid="posting-on"><strong>Posting is turned on for this server by the operator.</strong> Finance can post approved journals to Xero from this page.</div> : null}
        {postingOn ? <><p className={s.row}>{signed ? <Chip tone="ok" testId="post-rules-signed">Posting rules signed</Chip> : <Chip tone="warn" testId="post-rules-unsigned">Posting rules not signed</Chip>}
          <span className={s.small}>{signed ? "Only approved reconciliations post. Before anything is sent, Clearline checks Xero's base currency, timezone and lock dates, and that each invoice is open there." : "Nothing is posted until an Admin signs the posting rules. Use the accounting export file meanwhile."}</span></p>
        {pick && xero && mayPrepare ? <EntityMonthForm action="/control/merchant/ledger" entities={shell.entities} entity={pick.entity} month={pick.month} label="Choose entity and month" /> : null}
        {!signed && me && pick && proposals.length > 0 && can(ctx.role, "merchant_export") ? <PreviewFiles entity={pick.entity.id} month={pick.month} /> : null}
        {xero && mayPrepare ? (proposals.length === 0 ? <Empty>No proposed journals for this entity and month.</Empty> : (
          <ul className={g.downloadList} data-testid="post-list">{proposals.map((j) => {
            const x = postingOf(j.id);
            return <li key={j.id}><Mono>{j.id}</Mono> {x ? <Chip tone={POST_STATUS[x.status].tone}>{POST_STATUS[x.status].label}</Chip> : null}
              {signed && !x ? <PostToXeroButton connectionId={xero.id} proposalId={j.id} /> : null}</li>;
          })}</ul>)) : <p className={s.small}>{mayPrepare ? "Connect Xero to post." : "Finance posts to Xero."}</p>}</> : <>
        <div className={s.warnBox} role="note" data-testid="posting-off"><strong>Nothing posts automatically. Posting to Xero is turned off on this server.</strong> These are previews of the proposed journals; use the accounting export file to take them into your ledger.</div>
        {pick && mayPrepare ? <EntityMonthForm action="/control/merchant/ledger" entities={shell.entities} entity={pick.entity} month={pick.month} label="Choose entity and month" /> : null}
        {me && pick && proposals.length > 0 && can(ctx.role, "merchant_export") ? <PreviewFiles entity={pick.entity.id} month={pick.month} /> : null}
        {me ? (proposals.length === 0 ? <Empty>No proposed journals for this entity and month.</Empty> : (
          <ul className={g.downloadList} data-testid="post-preview">{proposals.map((j) => (
            <li key={j.id}><Mono>{j.id}</Mono> <Chip tone="plain">Preview, not posted</Chip>
              <table className={s.table}><caption className="sr-only">Lines of journal {j.id}</caption>
                <thead><tr><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
                <tbody>{(j.lines as { side: string; account: string; amountMinor: string }[]).map((l, i) => <tr key={i}><td>{MERCHANT_ACCOUNTS[l.account as keyof typeof MERCHANT_ACCOUNTS] ?? l.account}</td>
                  <td>{l.side === "debit" ? <FiatAmount minor={l.amountMinor} currency={me.currency} /> : null}</td><td>{l.side === "credit" ? <FiatAmount minor={l.amountMinor} currency={me.currency} /> : null}</td></tr>)}</tbody>
              </table></li>))}</ul>)) : <p className={s.small}>{mayPrepare ? "Choose an entity and month to preview its journals." : "Finance previews journals."}</p>}</>}
      </section>

      <section className={s.section} aria-labelledby="log">
        <div className={m.titleRow}>
          <h2 className={s.h2} id="log">Posting log</h2>
          {/* B145: every posting the log keeps (up to 200), entity scope applied; Finance, an Approver or an Admin */}
          {can(ctx.role, "merchant_export") && postings.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${m.exportLink}`} href="/api/control/merchant/exports/ledger-postings" download data-testid="export-postings-csv">Export CSV</a> : null}
        </div>
        {postings.length === 0 ? <Empty>Nothing has been posted to Xero yet.</Empty> : (
          // B191: the log is a StaticTable like every other list (sort, filter, hide a column, kept per person, pages of 50)
          <div role="region" aria-label="Posting log table" tabIndex={0} className={g.region}>
            <StaticTable label="Posting log" filterLabel="Filter postings" testId="posting-log" pageSize={50} columnsKey={`clearline:ledger-postings:columns:${ctx.orgId}:${ctx.userId}`}
              initialSort={{ id: "updated", dir: "desc" }}
              columns={[
                { id: "journal", header: "Journal", sortable: true, hideable: false, rowHeader: true },
                { id: "status", header: "Status", sortable: true },
                { id: "xero", header: "In Xero" },
                { id: "error", header: "Why not posted", sortable: true },
                { id: "tries", header: "Tries", numeric: true, sortable: true },
                { id: "updated", header: "Last change", sortable: true },
                { id: "action", header: "Action", hideable: false },
              ]}
              rows={postings.map((x) => ({
                key: x.id, testId: "posting-row",
                sort: { journal: x.proposalId, status: POST_STATUS[x.status].label, error: x.error ?? "", tries: x.attempts, updated: x.updatedAt },
                filter: x.parts.map((p) => `${p.ref} ${p.externalId ?? ""}`).join(" "),
                cells: {
                  journal: <Mono>{x.proposalId}</Mono>,
                  status: <><Chip tone={POST_STATUS[x.status].tone}>{POST_STATUS[x.status].label}</Chip>{x.status === "posted" && x.reversal.length ? <span className={s.small}> {x.reversal.length} of {x.parts.filter((p) => p.externalId).length} taken back</span> : null}</>,
                  xero: x.parts.length ? <ul className={s.plainList}>{x.parts.map((p) => <li key={`${p.kind}-${p.ref}`}>{p.kind === "payment" ? `Payment of ${p.ref}` : "Manual journal (draft in Xero)"} {p.amount}: {p.externalId ? <Mono>{p.externalId}</Mono> : "not yet"}</li>)}</ul> : "Nothing",
                  error: x.error ?? "",
                  tries: x.attempts,
                  updated: <>{x.updatedAt.slice(0, 16).replace("T", " ")} UTC</>,
                  action: <>{postingOn && mayPrepare && !["posted", "sending", "reversed"].includes(x.status) && live.some((c) => c.id === x.connectionId && c.status === "active") ? <PostToXeroButton connectionId={x.connectionId} proposalId={x.proposalId} retry /> : null}
                    {x.status === "posted" && reversals.get(x.id) === "pending" ? <Chip tone="amber">Reversal waiting for approval</Chip> : null}
                    {postingOn && x.status === "posted" && reversals.get(x.id) === "approved" && (mayPrepare || mayDecide) ? <RetryReversalButton postingId={x.id} proposalId={x.proposalId} /> : null}
                    {postingOn && mayPrepare && x.status === "posted" && !reversals.has(x.id) ? <ReverseInXeroForm postingId={x.id} proposalId={x.proposalId} /> : null}</>,
                },
              }))} />
          </div>)}
        {postings.length >= POSTING_LOG_LIMIT ? <p className={s.small} data-testid="posting-log-capped">The newest {POSTING_LOG_LIMIT} of {postingsTotal.toLocaleString("en-US")} postings are shown, last change first. Export CSV has every one.</p> : null}
      </section>

      <section className={s.section} aria-labelledby="drafts">
        <h2 className={s.h2} id="drafts">Draft journals in the ledger</h2>
        <p className={s.row}>{signed ? <Chip tone="ok" testId="rules-signed">Posting rules signed</Chip> : <Chip tone="warn" testId="rules-unsigned">Posting rules not signed</Chip>}
          <span className={s.small}>{!postingOn ? "Writing to Xero is turned off on this server, drafts included. Nothing is written; use the accounting export file." : signed ? "Journal proposals may be written to Xero as drafts; a person posts them in Xero." : "Nothing is written to a ledger until the posting rules are signed. Use the accounting export file meanwhile."}</span></p>
        {pick && xero && mayPrepare ? <EntityMonthForm action="/control/merchant/ledger" entities={shell.entities} entity={pick.entity} month={pick.month} label="Choose entity and month" /> : null}
        {xero && mayPrepare ? (proposals.length === 0 ? <Empty>No proposed journals for this entity and month.</Empty> : (
          <ul className={g.downloadList}>{proposals.map((j) => {
            const d = drafts.find((x) => x.proposalId === j.id && x.connectionId === xero.id);
            return <li key={j.id}><Mono>{j.id}</Mono> {d ? <Chip tone={d.status === "drafted" ? "ok" : d.status === "failed" ? "warn" : "amber"}>{d.status === "drafted" ? `Draft ${d.externalId}` : d.status}</Chip> : null}
              {postingOn && signed && d?.status !== "drafted" && !postingOf(j.id) ? <DraftJournalButton connectionId={xero.id} proposalId={j.id} /> : null}</li>;
          })}</ul>)) : <p className={s.small}>{mayPrepare ? "Connect Xero to write drafts." : "Finance writes drafts."}</p>}
      </section>
    </>
  );
}
