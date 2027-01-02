import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { merchantMember } from "@/server/merchant-page";
import { can } from "@/server/authz";
import { pageNow } from "@/server/demo-build";
import { walletAdmin, walletsView, type WalletAdmin } from "@/server/wallets";
import { solanaWalletsOn } from "@/server/onboarding/wizard";
import { walletAddressHint } from "@/lib/clearline/onboarding/wallets";
import { WALLET_TABS, WALLET_TAB_LABEL, depositLinkWhenNoneListed, walletTab, walletsTitleCount, type WalletRow, type WalletTab } from "@/lib/clearline/merchant/wallets-view";
import { lagWords, syncChipWords } from "@/lib/clearline/merchant/sync-view";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import o from "@/components/merchant/overview.module.css";
import w from "@/components/merchant/wallets.module.css";
import { FlashMessage } from "@/components/control/forms";
import { ActionButton, JsonForm } from "@/components/onboarding/forms";
import { ChainBadge, networkName } from "@/components/merchant/chain-token";
import { WalletCsvImport } from "@/components/merchant/WalletCsvImport";
import { DepthTable } from "@/components/merchant/DepthTable";
import { StaticTable, type StaticColumn, type StaticRow } from "@/components/merchant/StaticTable";
import { Empty, one } from "@/components/merchant/ui";
import { NoEntity } from "@/components/merchant/no-entity";
import { HashLink, Mono } from "@/components/ui";
import { WalletAddress } from "@/components/merchant/wallet-address";
import { OffchainCsvImport } from "@/components/merchant/OffchainCsvImport";
import { offchainCountInScope, offchainLinesInScope } from "@/server/offchain-transfers";
import { custodianSummary } from "@/lib/clearline/exports/month-end-pack";
import { ON_CHAIN_HELP, ON_CHAIN_WORDS, OFFCHAIN_TAB_LABEL, offchainTransactionsHref, type OffchainLine } from "@/lib/clearline/merchant/offchain-view";

export const metadata: Metadata = { title: "Wallets" };
const PATH = "/control/merchant/wallets", API = "/api/control/merchant/setup", FLASH = "wallets";
const n = (x: number) => x.toLocaleString("en-US");

const EMPTY: Record<WalletTab, string> = {
  listed: "No wallet listed yet. Until one is, Clearline reads the deposit addresses in your payment provider's report.",
  deposit: "No other receiving address in the transfers read so far.",
  counterparty: "No sending address yet: they appear once transfers are read.",
  removed: "No wallet has been removed.",
};
const ADMIN_NOTE: Record<Exclude<WalletAdmin, "open">, string> = {
  finished: "Setup is finished, so your operator adds or removes wallets.",
  operator: "Your operator adds or removes wallets on this deployment.",
  read_only: "An Admin with access to every entity adds or removes wallets.",
};

const columns = (tab: WalletTab, manage: boolean): StaticColumn[] => [
  { id: "label", header: tab === "listed" || tab === "removed" ? "Label" : "Listed as", sortable: true, hideable: false, rowHeader: true },
  { id: "chain", header: "Chain", sortable: true },
  { id: "address", header: "Address", sortable: true, hideable: false },
  { id: "tokens", header: "Tokens", sortable: true },
  { id: "amount", header: tab === "counterparty" ? "Sent, 30 d" : "Received, 30 d", numeric: true },
  { id: "transfers", header: "Transfers, 30 d", numeric: true, sortable: true },
  // B416 (mockup 06-wallets, design source `<th>Last block</th><th>Lag</th>`): quiet reference columns, left-aligned
  { id: "block", header: "Last block", sortable: true },
  ...(tab === "listed" ? [{ id: "lag", header: "Lag", sortable: true }] : []),
  { id: "status", header: "Sync", sortable: true },
  { id: "entity", header: "Entity", sortable: true, defaultHidden: tab !== "listed" || manage },
  { id: "all", header: "Transfers, all time", numeric: true, sortable: true, defaultHidden: true },
  ...(manage ? [{ id: "remove", header: "Change", hideable: false }] : []),
];

/** B240: the Custodian tab, movements uploaded from a custodian's or exchange's transaction history (B239). */
const OFFCHAIN_LIMIT = 500;
const offchainColumns: StaticColumn[] = [
  { id: "time", header: "Time", sortable: true, hideable: false, rowHeader: true },
  { id: "kind", header: "Kind", sortable: true },
  { id: "source", header: "Account", sortable: true },
  { id: "direction", header: "Direction", sortable: true },
  { id: "amount", header: "Amount", numeric: true, hideable: false },
  { id: "network", header: "Network", sortable: true },
  { id: "hash", header: "Tx hash" },
  { id: "onchain", header: "On chain", sortable: true },
  { id: "counterparty", header: "Counterparty", defaultHidden: true },
  { id: "id", header: "Their id", sortable: true, defaultHidden: true },
  { id: "entity", header: "Entity", sortable: true, defaultHidden: true },
];
const dash = <span className={s.muted}>–</span>;
const onchainBadge = (r: OffchainLine) => <span className={r.onChain === "final" ? o.stOk : r.onChain === "not_final" || r.onChain === "amount_differs" ? o.stW : o.stN} title={ON_CHAIN_HELP[r.onChain]} data-testid="offchain-onchain">{ON_CHAIN_WORDS[r.onChain]}</span>;
function offchainTxLink(r: OffchainLine): ReactNode {
  const href = offchainTransactionsHref(r);
  return href ? <Link className={w.sub} href={href} data-testid="offchain-tx-link">See in Transactions<span className={o.sr}> {r.txHash}</span></Link> : null;
}
function offchainRow(r: OffchainLine): StaticRow {
  const cells: Record<string, ReactNode> = {
    time: <Mono>{r.occurredAt.slice(0, 16).replace("T", " ")} UTC</Mono>,
    kind: r.kind,
    source: <>{r.source}<span className={w.sub}>{r.account}</span></>,
    direction: r.direction,
    amount: <span className={w.amount}><Mono>{r.amount}</Mono> {r.symbol}</span>,
    network: r.network ? networkName(r.network) : dash,
    // B244: the hash as everywhere else (short, copy, explorer); the on-chain words link to the payment Clearline read
    hash: r.txHash ? <HashLink value={r.txHash} network={r.network} data-testid="offchain-hash" /> : dash,
    onchain: <>{onchainBadge(r)}{offchainTxLink(r)}</>,
    counterparty: r.counterparty ? <Mono>{r.counterparty}</Mono> : dash,
    id: <Mono>{r.externalId}</Mono>,
    entity: r.entityId,
  };
  // B243: the on-chain words are searchable too ("not seen", "amount differs")
  return { key: r.key, testId: "offchain-row", cells, filter: `${r.source} ${r.account} ${r.externalId} ${r.txHash ?? ""} ${r.counterparty ?? ""} ${r.symbol} ${ON_CHAIN_WORDS[r.onChain]}`,
    sort: { time: r.occurredAt, kind: r.kind, source: `${r.source} ${r.account}`, direction: r.direction, network: r.network ?? "", onchain: ON_CHAIN_WORDS[r.onChain], id: r.externalId, entity: r.entityId } };
}

// B406 (mockup 06): the Sync chip is a dot and one short word; the time or retry stays in the title and for screen readers
function SyncChip({ status, tone }: { status: string; tone: WalletRow["tone"] }) {
  const { short, rest } = syncChipWords(status);
  return <span className={`${tone === "ok" ? o.stOk : tone === "warn" ? o.stW : o.stN} ${o.stDotted}`} title={rest ? status : undefined} data-testid="wallet-sync">
    <span className={o.stDot} aria-hidden="true" />{short}{rest ? <span className={o.sr}>{rest}</span> : null}</span>;
}

function staticRow(r: WalletRow, manage: boolean): StaticRow {
  const cells: Record<string, ReactNode> = {
    label: r.label ?? <span className={s.muted}>Not listed</span>,
    chain: <ChainBadge network={r.network} />,
    address: <WalletAddress value={r.address} network={r.network} />,
    // B416 (mockup 06: `<td class="sub">USDC</td>`): the token names are quiet text, as Last block and Lag (B405)
    tokens: <>{r.tokens.length ? <span className={s.muted} data-testid="wallet-tokens">{r.tokens.join(", ")}</span> : <span className={s.muted}>–</span>}{r.unlisted ? <span className={w.sub}>{n(r.unlisted)} of an unlisted token</span> : null}</>,
    amount: r.amounts30d.length ? <span className={m.received}>{r.amounts30d.map((a) => <span key={a.symbol} className={w.amount}><Mono>{a.amount}</Mono> {a.symbol}</span>)}</span> : <span className={s.muted}>–</span>,
    transfers: <Mono>{n(r.transfers30d)}</Mono>,
    // B405 (mockup 06-wallets-dark): Last block and Lag are quiet text, so the label, address and amounts lead the row
    block: r.lastBlock === null ? <span className={s.muted}>–</span> : <Mono className={s.muted}>{n(r.lastBlock)}</Mono>,
    lag: r.lag === null ? <span className={s.muted}>–</span> : <Mono className={s.muted}>{lagWords(r.lag)}</Mono>,
    status: <SyncChip status={r.status} tone={r.tone} />,
    entity: r.entityId,
    all: <Mono>{n(r.transfersAll)}</Mono>,
    ...(manage && r.id ? { remove: (
      <details className={w.remove}><summary>Remove<span className={o.sr}> {r.label}</span></summary>
        <p>Clearline stops reading it. Its history stays, and a removed wallet is not restored.</p>
        <ActionButton flashKey={FLASH} url={`${API}/remove-wallet`} body={{ walletId: r.id }} label="Remove wallet" success="Saved: the wallet was removed. Its history is kept." variant="danger" />
      </details>) } : {}),
  };
  return { key: r.key, testId: "wallet-row", cells, filter: `${r.address} ${r.network}`,
    sort: { label: r.label ?? "", chain: networkName(r.network), address: r.address, tokens: r.tokens.join(", "), transfers: r.transfers30d, block: r.lastBlock, lag: r.lag, status: r.status, entity: r.entityId, all: r.transfersAll } };
}

// B355: where the wallets table puts its search box and Columns (the tabs row, as mockup 06)
const SEARCH_SLOT = "wallets-search-slot", COLUMNS_SLOT = "wallets-columns-slot";

export default async function WalletsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, shell } = await merchantMember();
  const [v, admin] = await Promise.all([walletsView(ctx, pageNow(shell.dataMode)), walletAdmin(ctx)]);
  const asked = one((await searchParams).tab);
  const tab = walletTab(asked, { listed: v.rows.listed.length, deposit: v.rows.deposit.length });
  // An Auditor reads no uploaded custodian movements yet (B239), so the tab is not offered to one.
  const offchainOn = ctx.role !== "auditor", custodian = offchainOn && asked === "custodian";
  // B380: one more movement is read only to know that older ones exist; only then are they counted
  const offchainRead = offchainOn ? await offchainLinesInScope(ctx, OFFCHAIN_LIMIT + 1) : [];
  const offchainCapped = offchainRead.length > OFFCHAIN_LIMIT, offchain = offchainCapped ? offchainRead.slice(0, OFFCHAIN_LIMIT) : offchainRead;
  const offchainTotal = offchainCapped ? await offchainCountInScope(ctx) : offchain.length;
  const upload = custodian && can(ctx.role, "merchant_upload") && shell.entities.length > 0;
  const rows = v.rows[tab], manage = !custodian && admin === "open" && tab === "listed";
  const titleCount = walletsTitleCount(v.rows.listed.length, v.rows.deposit.length);
  const depositLink = depositLinkWhenNoneListed(v.rows.listed.length, v.rows.deposit.length);
  return (
    <>
      <p className={o.crumb} data-testid="crumb">Setup / Wallets</p>
      {/* before the forms, so the confirmation shows here and not inside a closed form after the reload */}
      <FlashMessage flashKey={FLASH} />
      <div className={w.head}>
        <h1 className={s.title}>Wallets <span className={m.titleCount} data-testid="wallets-count">{n(titleCount.count)}</span><span className={m.srOnly}> {titleCount.noun}</span></h1>
        <Link className={`${s.button} ${s.buttonSecondary} ${w.try}`} href={`${PATH}/try`} data-testid="try-wallet-link">Try a real wallet</Link>
        {!custodian && can(ctx.role, "merchant_export") && rows.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${w.export}`} href={`/api/control/merchant/exports/wallets${tab === "listed" ? "" : `?tab=${tab}`}`} download data-testid="export-wallets-csv">Export CSV</a> : null}
        {custodian && can(ctx.role, "merchant_export") && offchain.length > 0 ? <a className={`${s.button} ${s.buttonSecondary} ${w.export}`} href="/api/control/merchant/exports/wallets-custodian" download data-testid="export-offchain-csv">Export CSV</a> : null}
        {upload ? (
          <details className={w.add} data-testid="import-offchain">
            <summary className={s.button}>Upload file</summary>
            <div className={w.addForm}><OffchainCsvImport flashKey={FLASH} entities={shell.entities.map((e) => ({ id: e.id, name: e.name }))} /></div>
          </details>
        ) : null}
        {!custodian && admin === "open" && shell.entities.length ? (
          <details className={w.add} data-testid="import-wallets">
            <summary className={`${s.button} ${s.buttonSecondary}`}>Import CSV</summary>
            <div className={w.addForm}><WalletCsvImport flashKey={FLASH} entities={shell.entities.map((e) => ({ id: e.id, name: e.name }))} /></div>
          </details>
        ) : null}
        {!custodian && admin === "open" && shell.entities.length ? (
          <details className={w.add} data-testid="add-wallet">
            <summary className={s.button}>+ Add wallet</summary>
            <div className={w.addForm}>
              <JsonForm flashKey={FLASH} url={`${API}/wallets`} submit="Save wallets" success="Saved: the wallets were added. They are read at the next reconciliation."
                fields={[
                  { name: "entityId", label: "Entity", type: "select", required: true, options: shell.entities.map((e) => ({ value: e.id, label: `${e.id} · ${e.name}` })) },
                  { name: "addresses", label: "Wallet addresses", type: "textarea", required: true, maxLength: 10000, hint: walletAddressHint({ solana: solanaWalletsOn() }) },
                  { name: "label", label: "Label", required: true, maxLength: 80, hint: "e.g. Treasury – Tron." },
                ]} />
            </div>
          </details>
        ) : null}
        {/* B358 (mockup 06-wallets: the tabs start right under the title row): who adds wallets is said at the title
            row's right, where "+ Add wallet" sits for those who may add, not on a line of its own above the tabs */}
        {!custodian && admin !== "open" ? <p className={`${s.small} ${w.adminNote}`} data-testid="wallets-admin-note">{ADMIN_NOTE[admin]}</p> : null}
      </div>
      {(custodian ? can(ctx.role, "merchant_upload") : admin === "open") && !shell.entities.length ? <NoEntity role={ctx.role} /> : null}
      {/* B355 (mockup 06): the table's search box and Columns sit at the right of the tabs row, so the table starts right
          under the tabs; on a phone they drop under the tabs */}
      <div className={w.tabsRow} data-testid="wallet-tabs-row">
      <nav aria-label="Wallets by kind" data-testid="wallet-tabs">
        <ul className={m.statusTabs}>
          {WALLET_TABS.map((t) => <li key={t}><a href={`${PATH}?tab=${t}`} aria-current={t === tab && !custodian ? "page" : undefined} data-testid={`wallet-tab-${t}`}>{WALLET_TAB_LABEL[t]} <span className={m.statusTabCount}>{n(v.rows[t].length)}</span></a></li>)}
          {offchainOn ? <li><a href={`${PATH}?tab=custodian`} aria-current={custodian ? "page" : undefined} data-testid="wallet-tab-custodian">{OFFCHAIN_TAB_LABEL} <span className={m.statusTabCount}>{n(offchainTotal)}</span></a></li> : null}
        </ul>
      </nav>
      <div className={w.tabTools}>
        <div id={SEARCH_SLOT} className={`${m.txSearchSlot} ${w.searchSlot}`} />
        <div id={COLUMNS_SLOT} className={w.columnsSlot} />
      </div>
      </div>
      {custodian ? (
        offchain.length === 0
          ? <Empty>No custodian or exchange movements yet. {upload ? "Upload an account's transaction history as a CSV with \u201cUpload file\u201d." : "Finance or Payment Operations uploads an account's transaction history as a CSV."} Clearline never connects to the custodian or exchange and never asks for a key.</Empty>
          : (
            <div role="region" aria-label={`${OFFCHAIN_TAB_LABEL} table`}>
              <p className={s.small} data-testid="offchain-summary">{custodianSummary(offchain)}. Compared with transfers Clearline read on chain (same network, hash and exact amount); a provider file&rsquo;s claim never counts.</p>
              {offchainCapped ? <p className={s.small} data-testid="offchain-limit">Showing the newest {n(OFFCHAIN_LIMIT)} of {n(offchainTotal)} movements.{can(ctx.role, "merchant_export") ? " Export CSV has all of them." : ""}</p> : null}
              <StaticTable columns={offchainColumns} rows={offchain.map(offchainRow)} label={OFFCHAIN_TAB_LABEL} filterLabel="Search movements" pageSize={50}
                searchSlotId={SEARCH_SLOT} columnsSlotId={COLUMNS_SLOT} columnsKey={`clearline:wallets:custodian:columns:${ctx.orgId}:${ctx.userId}`} />
            </div>
          )
      ) : rows.length === 0 ? <Empty>{EMPTY[tab]}{tab === "listed" && depositLink ? <> <a href={depositLink.href} data-testid="wallets-empty-deposit-link">{depositLink.text}</a></> : null}</Empty> : (
        <div role="region" aria-label={`${WALLET_TAB_LABEL[tab]} table`}>
          <StaticTable columns={columns(tab, manage)} rows={rows.map((r) => staticRow(r, manage))} label={WALLET_TAB_LABEL[tab]} filterLabel="Search wallets" pageSize={50}
            searchSlotId={SEARCH_SLOT} columnsSlotId={COLUMNS_SLOT} columnsKey={`clearline:wallets:${tab}:columns:${ctx.orgId}:${ctx.userId}`} />
        </div>
      )}
      <div className={w.cards}>
        <DepthTable rows={v.depths} exportable={can(ctx.role, "merchant_export")} settingsLink />
        <section className={o.card} aria-labelledby="ro-h">
          <h2 className={o.hd} id="ro-h">Read-only access</h2>
          <p className={w.note}>Clearline only reads public addresses and transfer events. It never asks for private keys or seed phrases, never signs transactions and cannot move funds. Removing a wallet stops reading it and keeps its history in the audit log.</p>
        </section>
      </div>
    </>
  );
}
