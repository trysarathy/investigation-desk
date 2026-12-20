"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { DataTable, MiniRail, StatusBadge, isTypingTarget, type Column } from "@/components/ui";
import type { RailInput } from "@/components/ui/rail";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { BulkAssign } from "./bulk-assign";

/**
 * The open-exceptions queue: a dense table over the rows the server sent, with client sort and filter. Keyboard:
 * j / k move, Enter opens, "a" opens the selected exception at its Owner control, "e" opens it at "Attach
 * evidence", "x" selects it for a bulk re-assign (owners only; previewed, then undoable). There is no approve shortcut: approving always takes a click and a confirmation.
 */
export interface QueueRow {
  id: string; orderId: string | null; ownerRole: string; ownerName: string | null; age: string; openedAt: string; reason: string; nextStep: string;
  evidenceCount: number; noteCount: number; status: string; pendingResolutionVersion: number | null; typeLabel?: string; ownerUserId?: string | null;
  /** W3: the payment's clear line; null when the exception names no payment. */
  rail?: RailInput | null;
}

const railCell = (rail: RailInput | null | undefined) => (rail ? <span data-testid="exception-minirail"><MiniRail nodes={rail} /></span> : <span className={s.muted}>—</span>);
const railSort = (rail: RailInput | null | undefined) => (rail ? rail.filter((n) => n.state === "proven").length : null);

export const exceptionHref = (id: string, part?: "assign" | "evidence") => `/control/merchant/exceptions/${encodeURIComponent(id)}${part ? `#${part}` : ""}`;
const open = (id: string, part?: "assign" | "evidence") => window.location.assign(exceptionHref(id, part));

const COLUMNS: Column<QueueRow>[] = [
  { id: "exception", header: "Exception", hideable: false, rowHeader: true, sortValue: (r) => r.id, filterValue: (r) => `${r.id} ${r.orderId ?? ""}`,
    cell: (r) => <><a href={exceptionHref(r.id)} data-exception-id={r.id} className={s.mono}>{r.id}</a>{r.orderId ? <><br /><span className={s.small}>Payment <a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`} className={s.mono}>{r.orderId}</a></span></> : null}</> },
  { id: "rail", header: "Clear line", sortValue: (r) => railSort(r.rail), cell: (r) => railCell(r.rail) },
  { id: "type", header: "Type", sortValue: (r) => r.typeLabel ?? "", filterValue: (r) => r.typeLabel ?? "", cell: (r) => r.typeLabel ?? <span className={s.muted}>—</span> },
  { id: "owner", header: "Owner", sortValue: (r) => `${r.ownerRole} ${r.ownerName ?? ""}`, cell: (r) => <>{r.ownerRole}<br /><span className={s.small}>{r.ownerName ?? "Unassigned"}</span></> },
  // oldest first when sorted descending by age: the opening instant sorts ascending
  { id: "age", header: "Age", sortValue: (r) => r.openedAt, cell: (r) => <span title={r.openedAt} className="tabular-nums">{r.age}</span> },
  { id: "reason", header: "Reason", sortValue: (r) => r.reason, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.reason}>{r.reason}</span> },
  { id: "next", header: "Next step", sortValue: (r) => r.nextStep, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.nextStep}>{r.nextStep}</span> },
  { id: "evidence", header: "Evidence", numeric: true, sortValue: (r) => r.evidenceCount,
    cell: (r) => <>{r.evidenceCount ? `${r.evidenceCount} attached` : <span className={s.muted}>None</span>}{r.noteCount ? <><br /><span className={s.small}>{r.noteCount} note{r.noteCount === 1 ? "" : "s"}</span></> : null}</> },
  { id: "status", header: "Status", sortValue: (r) => (r.pendingResolutionVersion ? 2 : r.status === "in_review" ? 1 : 0),
    filterValue: (r) => (r.pendingResolutionVersion ? "awaiting approval" : r.status === "in_review" ? "In review" : "Open"),
    cell: (r) => (r.pendingResolutionVersion
      ? <StatusBadge kind="needs_review" label={`Resolution v${r.pendingResolutionVersion} awaiting approval`} wrap />
      : <StatusBadge kind="exception" label={r.status === "in_review" ? "In review" : "Open"} />) },
];

export function ExceptionsQueue({ rows, owners }: { rows: QueueRow[]; owners?: { userId: string; name: string; role: string }[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const bulk = !!owners;
  const columns = useMemo<Column<QueueRow>[]>(() => (bulk ? [{
    id: "select", header: "Select", hideable: false, sortValue: (r) => (selected.includes(r.id) ? 0 : 1),
    cell: (r) => <input type="checkbox" aria-label={`Select ${r.id}`} checked={selected.includes(r.id)} data-testid="exception-select"
      onChange={(e) => setSelected((cur) => (e.target.checked ? [...cur, r.id] : cur.filter((x) => x !== r.id)))} />,
  }, ...COLUMNS] : COLUMNS), [bulk, selected]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target as HTMLElement)) return;
    if (e.key !== "a" && e.key !== "e" && !(bulk && e.key === "x")) return;
    const tr = (e.target as HTMLElement).closest("tr");
    const id = tr?.querySelector<HTMLElement>("[data-exception-id]")?.dataset.exceptionId;
    if (!id) return;
    e.preventDefault();
    if (e.key === "x") setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    else open(id, e.key === "a" ? "assign" : "evidence");
  };
  return (
    <div role="region" aria-label="Open exceptions table" onKeyDown={onKeyDown} aria-describedby="queue-keys">
      <p id="queue-keys" className={s.small}>Keys: <kbd>j</kbd> / <kbd>k</kbd> move, <kbd>Enter</kbd> opens, <kbd>a</kbd> assigns, <kbd>e</kbd> adds evidence{bulk ? <>, <kbd>x</kbd> selects for a bulk re-assign, <kbd>⌘/Ctrl+Z</kbd> undoes the last one</> : null}.</p>
      {bulk ? <BulkAssign rows={rows.map((r) => ({ id: r.id, ownerUserId: r.ownerUserId ?? null, ownerName: r.ownerName }))} selected={selected} owners={owners} onClear={() => setSelected([])} /> : null}
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} label="Open exceptions" onOpen={(r) => open(r.id)} filterLabel="Filter open exceptions"
        virtualizeAbove={300} rowHeight={64} rowTestId={() => "exception-row"} />
    </div>
  );
}

/**
 * On an exception page: "a" moves to the Owner control, "e" to the evidence form, "n" to the note form; arriving with #assign or #evidence
 * (from the queue's keys) does the same. Ignored while typing.
 */
function focusPart(part: string) {
  const el = part === "assign" ? document.querySelector<HTMLElement>("#assign select") : part === "evidence" ? document.querySelector<HTMLElement>("#evidence textarea")
    : part === "note" ? document.querySelector<HTMLElement>("#note textarea") : null;
  if (!el) return false;
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
  return true;
}
export function ExceptionKeys() {
  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (h === "assign" || h === "evidence") requestAnimationFrame(() => focusPart(h));
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target as HTMLElement)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "a" && focusPart("assign")) e.preventDefault();
      else if (e.key === "e" && focusPart("evidence")) e.preventDefault();
      else if (e.key === "n" && focusPart("note")) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

export interface ReviewRow { orderId: string; owner: string; reason: string; nextStep: string; rail?: RailInput | null }
const REVIEW_COLUMNS: Column<ReviewRow>[] = [
  { id: "payment", header: "Payment", hideable: false, rowHeader: true, sortValue: (r) => r.orderId, cell: (r) => <a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`} className={s.mono}>{r.orderId}</a> },
  { id: "rail", header: "Clear line", sortValue: (r) => railSort(r.rail), cell: (r) => railCell(r.rail) },
  { id: "owner", header: "Owner", sortValue: (r) => r.owner, cell: (r) => r.owner },
  { id: "reason", header: "Reason", sortValue: (r) => r.reason, className: m.wrapCell, cell: (r) => r.reason },
  { id: "next", header: "Next step", sortValue: (r) => r.nextStep, className: m.wrapCell, cell: (r) => r.nextStep },
];

/** Payments the engine suggested for a person's review (not exceptions): the same dense table. */
export function ReviewQueue({ rows }: { rows: ReviewRow[] }) {
  return (
    <div role="region" aria-label="Suggested for review table">
      <DataTable rows={rows} columns={REVIEW_COLUMNS} rowKey={(r) => r.orderId} label="Suggested for review" filterLabel="Filter payments to review"
        onOpen={(r) => window.location.assign(`/control/merchant/payments/${encodeURIComponent(r.orderId)}`)} virtualizeAbove={Infinity} />
    </div>
  );
}
