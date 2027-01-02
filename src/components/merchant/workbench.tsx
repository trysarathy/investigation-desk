"use client";

import { useMemo, useRef, useState } from "react";
import { DataTable, type Column } from "@/components/ui";
import { shortenMiddle } from "@/components/ui/logic";
import { fmtToken } from "@/lib/clearline/merchant/amounts";
import { localDay } from "@/lib/clearline/merchant/reports-view";
import { localDayText, localMinuteText, mixedOffsets, offsetLabel, timeHeader, timeTitle } from "@/lib/clearline/merchant/tx-time";
import { DUE_FILTERS, WB_SUGGESTION_ORDER_TEXT, compareSelection, invoiceSuggestions, suggestionTypeLabel, counterpartyOptions, customerOptions, fitsCounterparty, fitsCustomer, fitsDue, type DueFilter, policiesFromWire, soleOpenInvoice, type WbInvoice, type WbPayment, type WbPolicyWire, type WbSuggestion } from "@/lib/clearline/merchant/workbench";
import s from "@/components/control/control.module.css";
import { ChainBadge, networkName } from "./chain-token";
import { FiatAmount } from "./FiatAmount";
import m from "./merchant.module.css";
import w from "./workbench.module.css";

interface Entity { id: string; name: string; utcOffsetMinutes: number; currency?: string }
/** Past this many rows a list scrolls inside its card (the shared table's windowing), so sort and filter cover every row. */
const WINDOW = { virtualizeAbove: 12, maxHeight: 420 } as const;
// B354: where each list's table puts its search box and Columns (on the filter row, as mockup 04)
const PAY_SEARCH_SLOT = "wb-pay-search-slot", PAY_COLUMNS_SLOT = "wb-pay-columns-slot";
const INV_SEARCH_SLOT = "wb-inv-search-slot", INV_COLUMNS_SLOT = "wb-inv-columns-slot";
const SUG_SEARCH_SLOT = "wb-sug-search-slot", SUG_COLUMNS_SLOT = "wb-sug-columns-slot";

/**
 * v4 M3b (mockup 04-reconciliation-dark): the two lists, the selection bar and the suggested matches. Picking rows only
 * compares amounts in the browser (exact bigints); "Propose match" opens the allocation page with the pick filled in,
 * where a person saves and submits it and a different person approves.
 */
export function Workbench({ payments, invoices, suggestions, policies, entities, canPropose, sourceNote = null }: {
  payments: WbPayment[]; invoices: WbInvoice[]; suggestions: WbSuggestion[]; policies: WbPolicyWire; entities: Entity[]; canPropose: boolean;
  /** B208: where the open invoices were read from, worked out on the server at render time. */
  sourceNote?: string | null;
}) {
  const [pay, setPay] = useState<string | null>(null);
  const [inv, setInv] = useState<string[]>([]);
  const [chain, setChain] = useState("");
  const [who, setWho] = useState("");
  const [customer, setCustomer] = useState("");
  const [due, setDue] = useState<DueFilter>("");
  // read once per render in the browser; "past due" uses each invoice's entity day, as the aging report does
  const [now] = useState(() => new Date().toISOString());
  const bar = useRef<HTMLElement>(null);
  const byPay = useMemo(() => new Map(payments.map((p) => [p.key, p])), [payments]);
  const byInv = useMemo(() => new Map(invoices.map((i) => [i.orderId, i])), [invoices]);
  const pol = useMemo(() => policiesFromWire(policies), [policies]);
  const p = pay ? byPay.get(pay) : undefined;
  const picked = inv.flatMap((id) => byInv.get(id) ?? []);
  // one picked invoice with a known open amount shows it beside its number: "INV-20481 · 2,500.00 USD" (B212)
  const one1 = soleOpenInvoice(picked);
  const cmp = compareSelection(p, picked, pol, entities.find((e) => e.id === p?.entityId)?.currency ?? null);
  const suggested = pay ? suggestions.find((x) => x.key === pay) : undefined;
  // B287: every open invoice a suggestion names shows its confidence, as in mockup 04, not only the picked payment's
  const forInvoice = useMemo(() => invoiceSuggestions(suggestions, pay), [suggestions, pay]);
  const offset = (id: string | null) => entities.find((e) => e.id === id)?.utcOffsetMinutes ?? 0;
  const chains = [...new Set(payments.map((x) => x.network))].sort();
  const whoOptions = counterpartyOptions(payments), customers = customerOptions(invoices), hasDue = invoices.some((x) => x.dueOn);
  const shownPay = payments.filter((x) => (!chain || x.network === chain) && fitsCounterparty(who, x));
  const fitInv = invoices.filter((x) => fitsCustomer(customer, x) && fitsDue(due, x.dueOn, localDay(now, offset(x.entityId))));
  // the invoice suggested for the picked payment comes first, so it is in view
  const shownInv = suggested ? [...fitInv].sort((a, b) => Number(b.orderId === suggested.orderId) - Number(a.orderId === suggested.orderId)) : fitInv;
  const toggle = (id: string) => setInv((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  const amount = (x: WbPayment) => fmtToken(BigInt(x.baseUnits), x.decimals, x.symbol);
  const short = (x: WbPayment) => shortenMiddle(x.from, 6, 4);
  // Counterparty as in mockup 04 (B206): the customer this address already paid in a closed match, else "Unknown · 0x5c1d…a903"
  const sender = (x: WbPayment) => (x.counterparty
    ? <span className={w.customer} title={`${x.from} · paid ${x.counterparty} before`}>{x.counterparty}</span>
    : <span className={w.sender} title={x.from}><span className={s.muted}>Unknown ·</span> <span className={s.mono}>{short(x)}</span></span>);
  const senderText = (x: WbPayment) => x.counterparty ?? `Unknown ${short(x)}`;

  const payZones = mixedOffsets(shownPay.map((x) => offset(x.entityId)));
  const payCols: Column<WbPayment>[] = [
    { id: "pick", header: <span className="sr-only">Pick</span>, headerText: "Pick", hideable: false,
      cell: (x) => <input type="checkbox" className={w.box} checked={pay === x.key} onChange={() => setPay(pay === x.key ? null : x.key)} aria-label={`Pick payment ${amount(x)} from ${senderText(x)}`} /> },
    // "1 Dec 10:14" as in mockup 04 (B204): the year and seconds are in the title, so the Amount column fits at 1440 px
    { id: "time", header: timeHeader(shownPay.map((x) => offset(x.entityId))), headerText: "Time", sortValue: (x) => x.at,
      // B387: payments in several time zones: each cell names its own, as the header cannot
      cell: (x) => <time className={`${s.mono} ${s.muted}`} dateTime={x.at} title={timeTitle(x.at, offset(x.entityId))}>{localMinuteText(x.at, offset(x.entityId))}{payZones ? ` ${offsetLabel(offset(x.entityId))}` : ""}</time> },
    { id: "chain", header: "Chain", sortValue: (x) => x.network, cell: (x) => <ChainBadge network={x.network} /> },
    { id: "from", header: "Counterparty", rowHeader: true, className: w.fill, sortValue: (x) => senderText(x), filterValue: (x) => `${x.counterparty ?? ""} ${x.from} ${x.txHash} ${x.claimOrderId ?? ""}`, cell: sender },
    { id: "amount", header: "Amount", numeric: true, sortValue: (x) => Number(x.baseUnits) / 10 ** x.decimals, filterValue: amount,
      // the number and the token stay whole but may sit on two lines below 1200 px, so a long token name ("Unlisted token")
      // never pushes the column out of the card (B204); from 1200 px a listed token's amount is on one line, as mockup 04 (B394)
      cell: (x) => <span className={`${s.mono} ${w.amount}`} data-testid="wb-payment-amount" data-long-token={x.symbol.length > 6 ? "" : undefined}><span>{fmtToken(BigInt(x.baseUnits), x.decimals, "").trim()}</span> <span>{x.symbol}</span></span> },
    { id: "credited", header: "Value", numeric: true, defaultHidden: true, sortValue: (x) => (x.creditedMinor ? Number(x.creditedMinor) : null), cell: (x) => (x.creditedMinor ? <FiatAmount minor={x.creditedMinor} currency={x.currency!} /> : <span className={s.muted}>Not recorded</span>) },
    { id: "tx", header: "Transaction", defaultHidden: true, sortValue: (x) => x.txHash, cell: (x) => <span className={s.mono} title={x.txHash}>{shortenMiddle(x.txHash, 6, 4)}</span> },
  ];
  const invCols: Column<WbInvoice>[] = [
    { id: "pick", header: <span className="sr-only">Pick</span>, headerText: "Pick", hideable: false,
      cell: (x) => <input type="checkbox" className={w.box} checked={inv.includes(x.orderId)} onChange={() => toggle(x.orderId)} aria-label={`Pick invoice ${x.orderId}${x.customer ? ` for ${x.customer}` : ""}`} /> },
    { id: "invoice", header: "Invoice", rowHeader: true, sortValue: (x) => x.orderId, cell: (x) => <a className={`${s.mono} ${m.inkId}`} href={`/control/merchant/payments/${encodeURIComponent(x.orderId)}`}>{x.orderId}</a> },
    // Customer and Due as in mockup 04 (B205), from the same sources as the Invoices screen; Issued stays one click away
    { id: "customer", header: "Customer", className: w.fill, sortValue: (x) => x.customer, filterValue: (x) => `${x.orderId} ${x.customer ?? ""}`, cell: (x) => (x.customer ? <span className={w.customer} title={x.customer}>{x.customer}</span> : <span className={s.muted}>–</span>) },
    { id: "open", header: "Open amount", numeric: true, sortValue: (x) => (x.openMinor ? Number(x.openMinor) : null), cell: (x) => (x.openMinor ? <FiatAmount minor={x.openMinor} currency={x.currency} /> : <span className={s.muted}>Priced in a token</span>) },
    { id: "due", header: "Due", sortValue: (x) => x.dueOn,
      cell: (x) => (x.dueOn ? <time className={`${s.mono} ${s.muted}`} dateTime={x.dueOn} title={x.dueOn}>{localDayText(`${x.dueOn}T00:00:00Z`, 0)}</time> : <span className={s.muted}>–</span>) },
    { id: "issued", header: "Issued", defaultHidden: true, sortValue: (x) => x.issuedAt, cell: (x) => <time className={`${s.mono} ${s.muted}`} dateTime={x.issuedAt} title={timeTitle(x.issuedAt, offset(x.entityId)).slice(0, 10)}>{localDayText(x.issuedAt, offset(x.entityId))}</time> },
    { id: "entity", header: "Entity", defaultHidden: true, sortValue: (x) => x.entityId, cell: (x) => x.entityId },
    { id: "suggested", header: "Suggested", sortValue: (x) => { const y = forInvoice.get(x.orderId); return y ? ({ High: 0, Medium: 1, Low: 2 })[y.band] + (y.closeCall ? 3 : 0) : null; },
      cell: (x) => { const y = forInvoice.get(x.orderId); if (!y) return null; const from = byPay.get(y.key); const label = y.closeCall ? "Too close to call" : y.band;
        // a button that fills the selection bar with that payment and this invoice, as "Compare" below does; it saves nothing
        return <button type="button" className={w.bandButton} onClick={() => compare(y)} data-testid="wb-invoice-suggested" title={from ? `Suggested: ${senderText(from)} · ${amount(from)}` : undefined}
          aria-label={`${label} suggestion for ${x.orderId}${from ? `: payment ${amount(from)} from ${senderText(from)}` : ""}. Compare them`}><Band band={label} /></button>; } },
  ];
  const compare = (x: WbSuggestion) => { setPay(x.key); setInv([x.orderId]); requestAnimationFrame(() => { bar.current?.scrollIntoView({ block: "nearest" }); bar.current?.focus({ preventScroll: true }); }); };
  const sugCols: Column<WbSuggestion>[] = [
    { id: "payment", header: "Payment", hideable: false, rowHeader: true, sortValue: (x) => byPay.get(x.key)!.at, filterValue: (x) => `${byPay.get(x.key)!.counterparty ?? ""} ${byPay.get(x.key)!.from} ${amount(byPay.get(x.key)!)}`,
      cell: (x) => { const y = byPay.get(x.key)!; return <span className={w.sugPay} data-testid="wb-suggestion-payment"><span className={w.sugWho}>{sender(y)} ·</span> <span className={`${s.mono} ${w.sugAmount}`}>{amount(y)}</span></span>; } },
    { id: "invoice", header: "Invoice", sortValue: (x) => x.orderId, cell: (x) => <span className={s.mono}>{x.orderId}</span> },
    { id: "type", header: "Type", sortValue: (x) => suggestionTypeLabel(x), cell: (x) => <span className={w.tag} data-tone={x.type === "one_to_one" ? "plain" : "review"}>{suggestionTypeLabel(x)}</span> },
    { id: "difference", header: "Difference", numeric: true, sortValue: (x) => Number(x.differenceMinor), cell: (x) => <FiatAmount minor={x.differenceMinor} currency={x.currency} tone={x.type !== "one_to_one"} /> },
    { id: "confidence", header: "Confidence", sortValue: (x) => ({ High: 0, Medium: 1, Low: 2 })[x.band], cell: (x) => <Band band={x.closeCall ? "Too close to call" : x.band} /> },
    // B305 (mockup 04): a few words in the cell; the full sentence on hover and for screen readers, and in the CSV
    // B393 (mockup 04: one line a row): from 1200 px the column takes the table's spare width and the words stay on one
    // line, cut with "…" only when they still do not fit; the full sentence stays on hover and for screen readers
    { id: "reason", header: "Reason", className: w.reasonCol, filterValue: (x) => `${x.short} ${x.reason}`,
      cell: (x) => (x.short ? <span className={w.reason} title={x.reason} data-testid="wb-suggestion-reason"><span aria-hidden="true">{x.short}</span><span className="sr-only">{x.reason}</span></span> : <span className={w.reason} title={x.reason}>{x.reason}</span>) },
    // B210: "Compare" when a rule settles it within tolerance, "Review" for the rest (mockup 04's Accept/Review); both only
    // fill the selection bar, and a second person still approves the proposal
    { id: "act", header: <span className="sr-only">Compare</span>, headerText: "Compare", hideable: false, cell: (x) => { const verb = x.rule === "review" ? "Review" : "Compare"; return <button type="button" className={w.link} onClick={() => compare(x)} aria-label={`${verb} the payment with ${x.orderId}`} data-rule={x.rule}>{verb}</button>; } },
  ];

  return (
    <div className={w.root} data-testid="workbench">
      <div className={w.sides}>
        <section className={w.card} aria-labelledby="wb-pay" data-testid="unmatched-payments">
          <header className={w.head}><h2 id="wb-pay">Unmatched payments</h2><span>newest first</span></header>
          {/* B207: Chain and Counterparty as in mockup 04; each shows only when it can narrow the list. B354: the table's
              search box and Columns join this row (B348's slots), so the table starts right under the filters, as mockup 04 */}
          <div className={w.tools} data-testid="wb-pay-tools">
            {chains.length > 1 ? <span className={m.txChip}><label htmlFor="wb-f-chain">Chain</label><select id="wb-f-chain" value={chain} onChange={(e) => setChain(e.target.value)} data-testid="wb-chain"><option value="">Any</option>{chains.map((c) => <option key={c} value={c}>{networkName(c)}</option>)}</select></span> : null}
            {whoOptions.length > 1 ? <span className={m.txChip}><label htmlFor="wb-f-who">Counterparty</label><select id="wb-f-who" value={who} onChange={(e) => setWho(e.target.value)} data-testid="wb-counterparty"><option value="">Any</option>{whoOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></span> : null}
            <div id={PAY_SEARCH_SLOT} className={`${m.txSearchSlot} ${w.searchSlot}`} />
            <div id={PAY_COLUMNS_SLOT} className={w.columnsSlot} />
          </div>
          <DataTable rows={shownPay} columns={payCols} rowKey={(x) => x.key} label="Unmatched payments" filterLabel="Filter payments" {...WINDOW} searchSlotId={PAY_SEARCH_SLOT} columnsSlotId={PAY_COLUMNS_SLOT} rowTestId={() => "wb-payment"}
            emptyText={payments.length ? "No payment fits this filter." : "No payment is waiting for a match."} />
        </section>
        <section className={w.card} aria-labelledby="wb-inv" data-testid="open-invoices">
          <header className={w.head}><h2 id="wb-inv">Open invoices</h2><span data-testid="wb-invoice-source">{sourceNote ? `${sourceNote} · ` : ""}{suggested ? "suggested first" : "oldest first"}</span></header>
          {/* B207: Customer and Due as in mockup 04; Due only when some invoice has a due date. B354: search and Columns here too */}
          <div className={w.tools} data-testid="wb-inv-tools">
            {customers.length > 1 ? <span className={m.txChip}><label htmlFor="wb-f-customer">Customer</label><select id="wb-f-customer" value={customer} onChange={(e) => setCustomer(e.target.value)} data-testid="wb-customer"><option value="">Any</option>{customers.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></span> : null}
            {hasDue ? <span className={m.txChip}><label htmlFor="wb-f-due">Due</label><select id="wb-f-due" value={due} onChange={(e) => setDue(e.target.value as DueFilter)} data-testid="wb-due"><option value="">Any</option>{DUE_FILTERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></span> : null}
            <div id={INV_SEARCH_SLOT} className={`${m.txSearchSlot} ${w.searchSlot}`} />
            <div id={INV_COLUMNS_SLOT} className={w.columnsSlot} />
          </div>
          <DataTable rows={shownInv} columns={invCols} rowKey={(x) => x.orderId} label="Open invoices" filterLabel="Filter invoices" {...WINDOW} searchSlotId={INV_SEARCH_SLOT} columnsSlotId={INV_COLUMNS_SLOT} rowTestId={() => "wb-invoice"}
            emptyText={invoices.length ? "No invoice fits this filter." : "No open invoices."} />
        </section>
      </div>

      <section className={w.bar} aria-label="Selection" ref={bar} tabIndex={-1} data-testid="selection-bar">
        <div className={w.cell}><span>Selected payment</span><strong>{p ? <>{p.counterparty ? `${p.counterparty} · ` : null}<span className={s.mono}>{amount(p)}</span></> : "None"}</strong>
          {p?.creditedMinor ? <small>{p.receipt ? "valued at" : "credited"} <FiatAmount minor={p.creditedMinor} currency={p.currency!} /></small> : null}</div>
        {/* B212: the pair reads payment ⇄ invoice, then a rule before the difference, as in mockup 04 */}
        <span className={w.swap} aria-hidden="true">⇄</span>
        <div className={w.cell}><span>{picked.length > 1 ? "Selected invoices" : "Selected invoice"}</span>
          {one1 ? <strong data-testid="selected-invoice"><span className={s.mono}>{one1.orderId}</span> · <FiatAmount minor={one1.openMinor} currency={one1.currency} /></strong>
            : <strong className={s.mono} data-testid="selected-invoice">{picked.length ? picked.map((x) => x.orderId).join(", ") : "None"}</strong>}
          {cmp.ok && !one1 ? <small>open <FiatAmount minor={cmp.openMinor} currency={cmp.currency} /></small> : null}</div>
        {cmp.ok ? <span className={w.rule} aria-hidden="true" /> : null}
        {cmp.ok ? <div className={w.cell}><span>Difference</span><strong data-testid="difference"><FiatAmount minor={cmp.differenceMinor} currency={cmp.currency} tone={cmp.type !== "one_to_one"} /></strong></div> : null}
        {/* B342: the short note on screen, the whole sentence (with the journal's lines) on hover and for screen readers */}
        <p className={w.note} role="status" data-testid="selection-note" title={cmp.ok && cmp.short !== cmp.note ? cmp.note : undefined}>{!cmp.ok ? cmp.reason : cmp.short === cmp.note
          ? `${cmp.note} Nothing changes until a second person approves.`
          : <><span aria-hidden="true">{cmp.short} Nothing changes until a second person approves.</span><span className="sr-only">{cmp.note} Nothing changes until a second person approves.</span></>}</p>
        <div className={w.actions}>
          {pay || inv.length ? <button type="button" className="btn btn-sm" onClick={() => { setPay(null); setInv([]); }}>Clear</button> : null}
          {p && !p.paymentId && p.exceptionId ? <a className={`${s.button} ${w.go}`} href={`/control/merchant/exceptions/${encodeURIComponent(p.exceptionId)}`}>Open exception</a> : null}
          {p?.paymentId && p.proposal ? <a className={`${s.button} ${w.go}`} href={`/control/merchant/allocations/${encodeURIComponent(p.paymentId)}`}>Open the proposal</a> : null}
          {cmp.href ? canPropose ? <a className={`${s.button} ${w.go}`} href={cmp.href} data-testid="propose-match">Propose match</a> : <small>Payment Operations or Finance can propose this.</small> : null}
        </div>
      </section>

      <section className={w.card} id="suggested" tabIndex={-1} aria-labelledby="wb-sug" data-testid="suggested-matches">
        {/* B366 (mockup 04: the suggestions table starts right under its title row): the table's search box and Columns
            sit on the title row, after the order note, instead of a tools row of their own; they wrap under it on a phone */}
        <header className={`${w.head} ${w.sugHead}`}><h2 id="wb-sug">Suggested matches</h2>
          <span className={w.sugOrder} data-testid="wb-suggestion-order">{WB_SUGGESTION_ORDER_TEXT}</span>
          <div className={w.sugTools} data-testid="wb-sug-tools"><div id={SUG_SEARCH_SLOT} className={`${m.txSearchSlot} ${w.searchSlot}`} /><div id={SUG_COLUMNS_SLOT} className={w.columnsSlot} /></div>
        </header>
        <DataTable rows={suggestions} columns={sugCols} rowKey={(x) => x.key} label="Suggested matches" filterLabel="Filter suggestions" virtualizeAbove={Infinity} rowTestId={() => "wb-suggestion"}
          searchSlotId={SUG_SEARCH_SLOT} columnsSlotId={SUG_COLUMNS_SLOT}
          emptyText="No suggestion: no payment of known value fits an open invoice. You can still pick both above." />
      </section>
    </div>
  );
}

function Band({ band }: { band: string }) {
  return <span className={w.tag} data-tone={band === "High" ? "good" : "review"}>{band}</span>;
}
