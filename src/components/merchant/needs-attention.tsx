"use client";

import { DataTable, MiniRail, StatusBadge, type Column } from "@/components/ui";
import { NEEDS_A_RATE } from "@/lib/clearline/merchant/fiat-value";
import type { AttentionRow } from "@/lib/clearline/merchant/needs-attention";
import s from "@/components/control/control.module.css";
import { FiatAmount } from "./FiatAmount";
import { rowAnchor } from "@/lib/clearline/merchant/evidence-drawer";

/** D4: a row with an on-chain payment opens the evidence drawer (`?evidence=`), others open their exception page. */
export type DrawerRow = AttentionRow & { evidenceHref: string | null };

/**
 * v3 §10 screen 2 "Needs attention" (D3 part 3), the mockup's columns: Payment · Evidence (the clear line) · Status ·
 * Invoice · Received · Residual. Largest residual first. Rows open with Enter; j / k move (the shared DataTable keys).
 * D4: the payment link (and Enter) opens the right evidence drawer on this page, landing back on the same row.
 * The mockup's A approve / R reject keys are not offered here: approvals happen on the exception page (four-eyes).
 */
const money = (minor: string | null, currency: string, signed = false) => {
  if (minor === null) return <span className={s.muted}>{NEEDS_A_RATE}</span>;
  const pos = signed && BigInt(minor) > 0n;
  return <>{pos ? "+" : null}<FiatAmount minor={minor} currency={currency} tone={signed} /></>;
};
const num = (x: string | null) => (x === null ? null : Number(x));

export function NeedsAttentionTable({ rows, currency }: { rows: DrawerRow[]; currency: string }) {
  const columns: Column<DrawerRow>[] = [
    { id: "payment", header: "Payment", hideable: false, rowHeader: true, sortValue: (r) => r.orderId ?? r.key,
      cell: (r) => <><a href={r.evidenceHref ?? r.href} id={r.orderId ? rowAnchor(r.orderId) : undefined} className={s.mono} data-testid="attention-open">{r.orderId ?? r.exceptionId}</a>{r.exceptionId ? <><br /><span className={s.small}>{r.exceptionId} · {r.owner}</span></> : <><br /><span className={s.small}>{r.owner}</span></>}</> },
    { id: "evidence", header: "Evidence", sortValue: (r) => (r.rail ? r.rail.filter((n) => n.state === "proven").length : null),
      cell: (r) => (r.rail ? <span data-testid="attention-minirail"><MiniRail nodes={r.rail} /></span> : <span className={s.muted}>—</span>) },
    { id: "status", header: "Status", sortValue: (r) => r.chip.label, cell: (r) => <StatusBadge kind={r.chip.kind} label={r.chip.label} wrap /> },
    { id: "invoice", header: "Invoice", numeric: true, sortValue: (r) => num(r.invoiceMinor), cell: (r) => money(r.invoiceMinor, currency) },
    { id: "received", header: "Received", numeric: true, sortValue: (r) => num(r.receivedMinor), cell: (r) => money(r.receivedMinor, currency) },
    { id: "residual", header: "Residual", numeric: true, sortValue: (r) => num(r.residualMinor), cell: (r) => money(r.residualMinor, currency, true) },
  ];
  return (
    <DataTable rows={rows} columns={columns} rowKey={(r) => r.key} label="Needs attention" filterable={false}
      onOpen={(r) => window.location.assign(r.evidenceHref ?? r.href)} rowTestId={() => "attention-row"} />
  );
}
