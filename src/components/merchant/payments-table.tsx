"use client";

import { DataTable, HashLink, MiniRail, type Column } from "@/components/ui";
import { railFromMatch, railInputOfParts } from "@/lib/clearline/merchant/rail";
import type { MerchantPaymentRow } from "@/server/merchant";
import type { PartsSummary } from "@/server/merchant-ui";
import { NEEDS_A_RATE } from "@/lib/clearline/merchant/fiat-value";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { ChainBadge, TokenBadge, networkName } from "./chain-token";
import { localTimeText, mixedOffsets, offsetLabel, timeHeader, timeTitle } from "@/lib/clearline/merchant/tx-time";
import { shortenMiddle } from "@/components/ui/logic";
import { TX_DEFAULT_COLUMNS, txCause } from "@/lib/clearline/merchant/tx-status";
import { txRowAnchor } from "@/lib/clearline/merchant/tx-panel";
import { useMemo } from "react";
import { BankChip, ChainChip, Chip, DecisionChip, FiatAmount, LedgerChip, ProviderChip, decisionLabel, differenceLabel } from "./ui";

/** One page of payments (server paging, filters and search, B350), with client sort and column hiding on the rows shown. */
/** feat/chain-live: `chainCheck` is the payment's latest chain-check job: "checking" while it is queued or running. */
/** B224: `payer` is the invoice's customer, set only when the list may name who paid (`fromNamesPayer`). */
export type PaymentsTableRow = MerchantPaymentRow & { parts: PartsSummary | null; chainCheck?: "checking" | "failed" | null; panelHref?: string; isOpen?: boolean; payer?: string | null };
const Checking = () => <Chip tone="info" testId="chain-checking">Checking chain…</Chip>;

const DECISION_ORDER: Record<string, number> = { exception: 0, suggested_for_review: 1, matched_with_difference: 2, matched: 3 };
/** v4 M3b: a row opens the detail panel beside the list (`panelHref`); without one, the full payment page. */
const href = (r: PaymentsTableRow) => r.panelHref ?? `/control/merchant/payments/${encodeURIComponent(r.orderId)}`;

const COLUMNS: Column<PaymentsTableRow>[] = [
  { id: "order", header: "Invoice", hideable: false, rowHeader: true, sortValue: (r) => r.orderId, filterValue: (r) => `${r.orderId} ${r.txHashes.join(" ")}`,
    // a plain link: opening a payment is a full page load (the payment page renders on the server)
    cell: (r) => <a href={href(r)} id={txRowAnchor(r.orderId)} aria-current={r.isOpen ? "true" : undefined} className={`${s.mono} ${m.inkId} ${m.txId}`} data-testid="payment-open">{r.orderId}</a> },
  // v4 M3b (mockup 02-transactions): when the payment was received (earliest transfer), in the entity's local time
  { id: "time", header: "Time", sortValue: (r) => r.receivedAt, filterValue: (r) => (r.receivedAt ? localTimeText(r.receivedAt, r.utcOffsetMinutes ?? 0) : ""),
    cell: (r) => (r.receivedAt ? <time className={s.mono} dateTime={r.receivedAt} title={timeTitle(r.receivedAt, r.utcOffsetMinutes ?? 0)} data-testid="payment-time">{localTimeText(r.receivedAt, r.utcOffsetMinutes ?? 0)}</time> : <span className={s.muted}>—</span>) },
  // v4 (mockup 02-transactions): the chain and token of the payment's transfers, a mark and the name; several are listed
  { id: "network", header: "Chain", sortValue: (r) => r.networks.map(networkName).join(", ") || null, filterValue: (r) => r.networks.map(networkName).join(" "),
    cell: (r) => (r.networks.length ? <span className={`${m.markRow} ${m.markStack}`}>{r.networks.map((n) => <ChainBadge key={n} network={n} />)}</span> : <span className={s.muted}>—</span>) },
  { id: "token", header: "Token", sortValue: (r) => [...new Set(r.transfers.map((x) => x.symbol))].join(", ") || null, filterValue: (r) => r.transfers.map((x) => x.symbol).join(" "),
    cell: (r) => { const syms = [...new Set(r.transfers.map((x) => x.symbol))]; return syms.length ? <span className={`${m.markRow} ${m.markStack}`}>{syms.map((x) => <TokenBadge key={x} symbol={x} />)}</span> : <span className={s.muted}>—</span>; } },
  // v4 (mockup 02-transactions): the on-chain transaction, truncated, the hash itself the block-explorer link (accent, "↗", B329), with copy; "+N" when a
  // payment arrived in several transfers (all of them are on the payment's page)
  { id: "tx", header: "Tx hash", sortValue: (r) => r.transfers[0]?.txHash ?? null, filterValue: (r) => r.transfers.map((x) => `${x.network} ${x.txHash}`).join(" "),
    cell: (r) => (r.transfers.length ? <span data-testid="payment-tx"><HashLink value={r.transfers[0].txHash} network={r.transfers[0].network} linkText />{r.transfers.length > 1 ? <span className={s.muted}> +{r.transfers.length - 1}</span> : null}</span> : <span className={s.muted}>No transfer</span>) },
  // v4 (mockup 02-transactions): who sent it (the sender address, or the customer: B224) and where it arrived (the name
  // the entity gave that receiving wallet, else its address); "+N" when the payment arrived in several transfers. Copy and explorer links are in the detail panel, so the status fits on screen
  // B309 (mockup 02, "Lumen Retail" on one line a row): a name stays on one line; a long one ends in "…", the full name on hover
  // B224: a matched payment whose invoice names its customer reads the customer, the address on hover and for screen readers
  { id: "from", header: "From", className: m.fitCell, sortValue: (r) => r.payer ?? r.transfers[0]?.from ?? null, filterValue: (r) => `${r.payer ?? ""} ${r.transfers.map((x) => x.from ?? "").join(" ")}`,
    cell: (r) => { const from = r.transfers[0]?.from; if (!from) return <span className={s.muted}>—</span>;
      return <span data-testid="payment-from">{r.payer ? <span className={m.txName} title={`${r.payer} · ${from}`} data-testid="payment-from-payer">{r.payer}<span className="sr-only"> ({from})</span></span> : <Address value={from} />}{more(r)}</span>; } },
  { id: "to", header: "To", className: m.fitCell, sortValue: (r) => (r.transfers[0] ? r.transfers[0].toLabel ?? r.transfers[0].to : null), filterValue: (r) => r.transfers.map((x) => `${x.toLabel ?? ""} ${x.to}`).join(" "),
    cell: (r) => { const x = r.transfers[0]; if (!x) return <span className={s.muted}>—</span>;
      return <span data-testid="payment-to">{x.toLabel ? <span className={m.txName} title={`${x.toLabel} · ${x.to}`} data-testid="payment-to-label">{x.toLabel}<span className="sr-only"> ({x.to})</span></span> : <Address value={x.to} />}{more(r)}</span>; } },
  // v4 (mockup 02-transactions): the amount received on chain in token units (exact, from base units), and under it the
  // USD equivalent only from a recorded <TOKEN>/USD rate (its rate and source on hover); never an assumed 1:1 peg
  { id: "amount", header: "Amount", numeric: true, sortValue: (r) => (r.received.length === 1 ? scaled(r.received[0]) : null), filterValue: (r) => r.received.map((x) => x.text).join(" "),
    cell: (r) => <Received r={r} /> },
  // v4 (mockup 02-transactions): finality from the engine's own split. Transfers the engine counted are final (it
  // ignores any below the network's confirmation depth); "Pending" when it set at least one transfer aside as not final
  { id: "finality", header: "Finality", sortValue: (r) => (r.pendingTransfers > 0 ? 0 : r.transfers.length ? 1 : null), filterValue: (r) => (r.pendingTransfers > 0 ? "pending" : r.transfers.length ? "final" : ""),
    cell: (r) => <Finality r={r} /> },
  // v4 (mockup 02-transactions): what is wrong, by the exception queue's own names; "Matched" when nothing is
  { id: "explanation", header: "Status", sortValue: (r) => DECISION_ORDER[r.decision] ?? 9, filterValue: (r) => `${decisionLabel(r.decision)} ${txCause(r.decision, r.ruleId) ?? ""}`, cell: (r) => (r.chainCheck === "checking" ? <Checking /> : <Status r={r} />) },
  { id: "invoice", header: "Invoice amount", numeric: true,
    sortValue: (r) => ("priceToken" in r && r.priceToken ? r.fiatValueMinor ?? null : r.invoiceMinor === null ? null : BigInt(r.invoiceMinor)) as bigint | string | null,
    filterValue: (r) => r.currency,
    cell: (r) => <span data-testid="invoice-amount">{"priceToken" in r && r.priceToken
      // v1 (#173): a token-priced invoice shows its fiat value at a recorded rate, or "needs a rate" (never 0)
      ? (r.fiatValueMinor !== null ? <><FiatAmount minor={r.fiatValueMinor} currency={r.currency} /> <span className={s.muted}>(priced in a token)</span></> : <>{NEEDS_A_RATE} <span className={s.muted}>(priced in a token)</span></>)
      : <FiatAmount minor={r.invoiceMinor} currency={r.currency} />}</span> },
  // W3: the clear line (Invoice → Provider → Chain → Batch → Bank) as five marks; its words are the accessible name
  { id: "rail", header: "Clear line", sortValue: (r) => (r.parts ? railFromMatch(railInputOfParts(r.parts)).filter((n) => n.state === "proven").length : null),
    cell: (r) => (r.parts ? <span data-testid="payment-minirail"><MiniRail nodes={railFromMatch(railInputOfParts(r.parts))} /></span> : <span className={s.muted}>—</span>) },
  { id: "entity", header: "Entity", sortValue: (r) => r.entityId, cell: (r) => <span className={s.mono}>{r.entityId}</span> },
  { id: "chain", header: "Chain check", sortValue: (r) => r.parts?.chain.transfers ?? null, filterValue: (r) => r.networks.join(" "), cell: (r) => (r.chainCheck === "checking" ? <Checking /> : r.chainCheck === "failed" ? <Chip tone="warn" testId="chain-check-failed">Chain check failed</Chip> : <ChainChip p={r.parts ?? undefined} />) },
  { id: "provider", header: "Provider", sortValue: (r) => r.parts?.provider.claims.join(",") ?? null, cell: (r) => <ProviderChip p={r.parts ?? undefined} /> },
  { id: "bank", header: "Bank", sortValue: (r) => r.parts?.bank.status ?? null, filterValue: (r) => `${r.parts?.bank.status ?? ""} ${r.batchIds.join(" ")}`, cell: (r) => <BankChip p={r.parts ?? undefined} inTable /> },
  { id: "ledger", header: "Ledger", sortValue: (r) => r.parts?.ledger.label ?? null, cell: (r) => <LedgerChip p={r.parts ?? undefined} /> },
  { id: "differences", header: "Differences", sortValue: (r) => r.differenceTypes.map(differenceLabel).join(", "),
    cell: (r) => (r.differenceTypes.length ? r.differenceTypes.map(differenceLabel).join(", ") : <span className={s.muted}>None</span>) },
  { id: "age", header: "Age", numeric: true, sortValue: (r) => r.ageDays, cell: (r) => `${r.ageDays} d` },
];

/** A short address; the full one on hover and for a screen reader. */
// B290: a shortened address stays on one line ("TYW97o… / GwxU" broke at the ellipsis in the To column at 1440 px)
const Address = ({ value }: { value: string }) => <span className={s.mono} title={value}><span aria-hidden="true" className={m.oneLine}>{shortenMiddle(value)}</span><span className="sr-only">{value}</span></span>;

const more = (r: PaymentsTableRow) => (r.transfers.length > 1 ? <span className={s.muted}> +{r.transfers.length - 1}</span> : null);

/** Base units scaled to 18 decimals, so amounts with different decimals sort correctly (exact bigint). */
const scaled = (x: PaymentsTableRow["received"][number]) => BigInt(x.baseUnits) * 10n ** BigInt(Math.max(0, 18 - x.decimals));

/** The mockup's status chip: the cause on screen, the engine's decision for a screen reader (and for the tests). */
function Status({ r }: { r: PaymentsTableRow }) {
  const cause = txCause(r.decision, r.ruleId);
  if (!cause) return <span className={m.txStatus}><DecisionChip decision={r.decision} /></span>;
  return <span className={m.txStatus}><Chip tone={r.decision === "exception" ? "warn" : "amber"} testId="payment-cause">{cause}</Chip><span className="sr-only"> (<span data-testid="decision-chip">{decisionLabel(r.decision)}</span>)</span></span>;
}

function Received({ r }: { r: PaymentsTableRow }) {
  if (r.received.length === 0) return <span className={s.muted}>—</span>;
  return (
    <span className={m.received} data-testid="payment-amount">
      {r.received.map((x) => (
        <span key={x.symbol} className={m.receivedLine}>
          <span className={s.mono}>{x.text}</span>
          {x.usd.usdMinor !== null
            ? <span className={m.receivedUsd} title={x.usd.note} data-testid="payment-usd">≈ <FiatAmount minor={x.usd.usdMinor} currency="USD" /><span className="sr-only">. {x.usd.note}</span></span>
            : <span className={m.receivedUsd} title={x.usd.note} data-testid="payment-usd-none">No USD rate<span className="sr-only">. {x.usd.note}</span></span>}
        </span>
      ))}
    </span>
  );
}

function Finality({ r }: { r: PaymentsTableRow }) {
  if (r.pendingTransfers === 0 && r.transfers.length === 0) return <span className={s.muted}>—</span>;
  const pending = r.pendingTransfers > 0;
  const words = pending ? `Pending: ${r.pendingTransfers} transfer${r.pendingTransfers === 1 ? "" : "s"} not final yet` : "Final";
  return (
    <span className={m.finality} data-testid="payment-finality" title={words}>
      <span className={m.finalityTrack} aria-hidden="true"><span className={m.finalityFill} style={{ width: pending ? "33%" : "100%" }} /></span>
      <span className={pending ? undefined : s.muted}>{pending ? "Pending" : "Final"}</span>
      {pending ? <span className="sr-only">{words}</span> : null}
    </span>
  );
}

/** B387: the Time cell with its zone after it ("8 Dec 05:57:39 GMT+4"), used when the rows shown are in several zones. */
function timeWithZone(r: PaymentsTableRow) {
  if (!r.receivedAt) return <span className={s.muted}>—</span>;
  const o = r.utcOffsetMinutes ?? 0;
  return <time className={s.mono} dateTime={r.receivedAt} title={timeTitle(r.receivedAt, o)} data-testid="payment-time">{localTimeText(r.receivedAt, o)} <span className={s.muted} data-testid="payment-time-zone">{offsetLabel(o)}</span></time>;
}

export function PaymentsTable({ rows: given, openOrder, columnsKey, columnsSlotId }: { rows: PaymentsTableRow[]; openOrder?: string; columnsKey?: string; columnsSlotId?: string }) {
  const rows = useMemo(() => given.map((r) => (r.orderId === openOrder ? { ...r, isOpen: true } : r)), [given, openOrder]);
  // "Time (GMT+8)" when every row shown shares one offset; otherwise each cell's title names its own
  const header = timeHeader(rows.map((r) => r.utcOffsetMinutes));
  // B387: rows in several time zones: the header says only "Time", so each cell names its own zone
  const mixed = mixedOffsets(rows.map((r) => r.utcOffsetMinutes));
  const columns = useMemo(() => COLUMNS.map((c) => ({ ...c, ...(c.id === "time" ? { header, ...(mixed ? { cell: timeWithZone } : {}) } : {}), defaultHidden: !(TX_DEFAULT_COLUMNS as readonly string[]).includes(c.id) })), [header, mixed]);
  return (
    <div role="region" aria-label="Payments table" className={m.txTable}>
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.orderId} label="Payments" onOpen={(r) => window.location.assign(href(r))} filterable={false}
        virtualizeAbove={Infinity} columnsKey={columnsKey} columnsSlotId={columnsSlotId} rowTestId={() => "payment-row"} />
    </div>
  );
}
