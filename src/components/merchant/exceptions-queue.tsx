"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { DataTable, MiniRail, isTypingTarget, type Column } from "@/components/ui";
import type { RailInput } from "@/components/ui/rail";
import { initialsOf } from "@/lib/format";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { QUEUE_STATUS_WORD, type QueueStatus } from "@/lib/clearline/merchant/exception-queue";
import { BulkAssign } from "./bulk-assign";
import { FlashMessage } from "@/components/control/forms";
import { BulkComment, COMMENT_FLASH } from "./bulk-comment";
import q from "./exceptions-queue.module.css";

/**
 * The exceptions queue (v4 M3b, mockup 05-exceptions): a dense table over the rows the server sent, with client sort and
 * filter. Keyboard: j / k move, Enter opens, "a" opens the selected exception at its Owner control, "e" opens it at
 * "Attach evidence", "x" selects it for a bulk re-assign (owners only; previewed, then undoable). There is no approve
 * shortcut: approving always takes a click and a confirmation.
 */
export interface QueueRow {
  id: string; orderId: string | null; ownerRole: string; ownerName: string | null; ownerUserId: string | null; openedAt: string; reason: string; nextStep: string;
  evidenceCount: number; noteCount: number; pendingResolutionVersion: number | null; typeLabel: string; tone: "review" | "exception";
  queueStatus: QueueStatus;
  /** B215: what the exception names when it has no invoice: the receipt's sender (or "Sender not on file") and its network. */
  subject: { text: string; title: string; address: boolean } | null;
  /** B213: the invoice's customer, as the Invoices screen names it; null when no source names one (never guessed). */
  customer?: string | null;
  /** "3 d" for an open row, null once closed; late = past its age target of `slaDays`. */
  age: string | null; late: boolean; slaDays: number;
  /** Formatted on the server from exact minor or base units; `sort` keeps the exact number. */
  amount: { text: string; unit: string; sort: string } | "needs_rate" | null;
  suggestion: { label: string; sentence: string } | null;
  /** W3: the payment's clear line; null when the exception names no payment. */
  rail: RailInput | null;
}

const railCell = (rail: RailInput | null | undefined) => (rail ? <span data-testid="exception-minirail"><MiniRail nodes={rail} /></span> : <span className={s.muted}>—</span>);
const railSort = (rail: RailInput | null | undefined) => (rail ? rail.filter((n) => n.state === "proven").length : null);

export const exceptionHref = (id: string, part?: "assign" | "evidence") => `/control/merchant/exceptions/${encodeURIComponent(id)}${part ? `#${part}` : ""}`;
const open = (id: string, part?: "assign" | "evidence") => window.location.assign(exceptionHref(id, part));

const STATUS_CLASS: Record<QueueStatus, string> = { open: q.neutral, investigating: q.review, resolved: q.matched, written_off: q.neutral };

const COLUMNS: Column<QueueRow>[] = [
  { id: "exception", header: "ID", hideable: false, rowHeader: true, sortValue: (r) => r.id, filterValue: (r) => `${r.id} ${r.reason}`,
    cell: (r) => <a href={exceptionHref(r.id)} data-exception-id={r.id} className={q.id} title={r.id}>{r.id}</a> },
  { id: "type", header: "Type", sortValue: (r) => r.typeLabel, cell: (r) => <span className={`${q.pill} ${r.tone === "review" ? q.review : q.exception}`} title={r.reason} data-testid="exception-type"><span className={q.dot} aria-hidden="true" />{r.typeLabel}</span> },
  { id: "payment", header: "Payment / invoice", sortValue: (r) => r.orderId ?? r.subject?.text ?? "", filterValue: (r) => [r.customer, r.orderId ?? r.subject?.text, r.subject?.title].filter(Boolean).join(" "),
    // B304 (mockup 05): "Customer · INV-…" on one line, as the mockup; the column takes the width it needs.
    // B388 (mockup 05: "Lumen Retail · INV-20481" all in ink): the invoice number is B328's `inkId` link, monospace in ink,
    // underlined on hover and focus; the monospace face is what sets it apart from the customer name (axe link-in-text-block)
    cell: (r) => (r.orderId ? <span className={m.oneLine} data-testid="exception-payment">{r.customer ? <span data-testid="exception-customer">{r.customer} · </span> : null}<a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`} className={`${s.mono} ${m.inkId}`} data-testid="exception-invoice-link">{r.orderId}</a></span> : r.subject ? <span className={`${m.oneLine} ${r.subject.address ? s.mono : ""}`} title={r.subject.title} data-testid="exception-sender">{r.subject.text}</span> : <span className={s.muted}>No invoice</span>) },
  { id: "amount", header: "Amount", numeric: true, sortValue: (r) => (r.amount && r.amount !== "needs_rate" ? r.amount.sort : null), filterValue: (r) => (r.amount && r.amount !== "needs_rate" ? `${r.amount.text} ${r.amount.unit}` : ""),
    cell: (r) => <span className={q.amount} data-testid="exception-amount">{r.amount === "needs_rate" ? <span className={s.muted}>needs a rate</span> : r.amount ? <>{r.amount.text} <span className={q.unit}>{r.amount.unit}</span></> : <span className={s.muted}>—</span>}</span> },
  { id: "owner", header: "Owner", sortValue: (r) => r.ownerName ?? "", filterValue: (r) => r.ownerName ?? "Unassigned",
    cell: (r) => (r.ownerName ? <span title={r.ownerName}><span className={q.avatar} aria-hidden="true">{initialsOf(r.ownerName)}</span><span className={m.srOnly}>{r.ownerName}</span></span> : <span className={s.muted}>Unassigned</span>) },
  { id: "status", header: "Status", sortValue: (r) => QUEUE_STATUS_WORD[r.queueStatus],
    cell: (r) => <><span className={`${q.pill} ${STATUS_CLASS[r.queueStatus]}`} data-testid="exception-queue-status">{QUEUE_STATUS_WORD[r.queueStatus]}</span>{r.pendingResolutionVersion ? <span className={q.sub}>v{r.pendingResolutionVersion} awaits approval</span> : null}</> },
  // oldest first when sorted ascending: the opening instant; the age target is written out, never colour alone.
  // B313 (mockup 05 "3 d", one line): a late age says "late" on the same line; the target is in its title and for screen readers
  { id: "age", header: "Age", sortValue: (r) => r.openedAt, filterValue: () => "",
    cell: (r) => (r.age ? <span className={r.late ? q.late : q.age} title={`Opened ${r.openedAt}. Target: ${r.slaDays} days.`} data-testid={r.late ? "exception-late" : undefined}>{r.age}{r.late ? <span className={q.lateWord} data-testid="exception-late-word"> late<span className={m.srOnly}>, over the {r.slaDays} day target</span></span> : null}</span> : <span className={s.muted}>—</span>) },
  { id: "suggestion", header: "Suggested resolution", className: `${m.fitCell} ${q.suggestCell}`, sortValue: (r) => r.suggestion?.label ?? "",
    cell: (r) => (r.suggestion ? <span className={q.suggestion} title={`${r.suggestion.label}. ${r.suggestion.sentence}`} data-testid="exception-suggestion">{r.suggestion.label}</span> : <span className={s.muted}>—</span>) },
  { id: "team", header: "Team", defaultHidden: true, sortValue: (r) => r.ownerRole, cell: (r) => r.ownerRole },
  { id: "rail", header: "Clear line", defaultHidden: true, sortValue: (r) => railSort(r.rail), cell: (r) => railCell(r.rail) },
  { id: "reason", header: "Reason", defaultHidden: true, sortValue: (r) => r.reason, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.reason}>{r.reason}</span> },
  { id: "next", header: "Next step", defaultHidden: true, sortValue: (r) => r.nextStep, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.nextStep}>{r.nextStep}</span> },
  { id: "evidence", header: "Evidence and notes", defaultHidden: true, numeric: true, sortValue: (r) => r.evidenceCount + r.noteCount, cell: (r) => `${r.evidenceCount} / ${r.noteCount}` },
];

export function ExceptionsQueue({ rows, label, owners, columnsKey, columnsSlotId, searchSlotId }: { rows: QueueRow[]; label: string; owners?: { userId: string; name: string; role: string }[]; columnsKey?: string; columnsSlotId?: string; searchSlotId?: string }) {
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
    <div role="region" aria-label={`${label} table`} onKeyDown={onKeyDown} aria-describedby="queue-keys">
      {bulk ? <FlashMessage flashKey={COMMENT_FLASH} /> : null}
      {bulk ? <BulkAssign rows={rows.map((r) => ({ id: r.id, ownerUserId: r.ownerUserId, ownerName: r.ownerName }))} selected={selected} owners={owners} onClear={() => setSelected([])}
        extra={<BulkComment selected={selected} onSelect={setSelected} />} /> : null}
      {/* B326: the narrower cell padding lets every column fit 1440 px on every tab (mockup 05) */}
      <div className={q.queueTable}>
        <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} label={label} onOpen={(r) => open(r.id)} filterLabel="Search exceptions"
          pageSize={50} columnsKey={columnsKey} columnsSlotId={columnsSlotId} searchSlotId={searchSlotId} rowTestId={() => "exception-row"} />
      </div>
      <p id="queue-keys" className={q.keys}>Keys: <kbd>j</kbd> / <kbd>k</kbd> move, <kbd>Enter</kbd> opens, <kbd>a</kbd> assigns, <kbd>e</kbd> adds evidence{bulk ? <>, <kbd>x</kbd> selects for a bulk re-assign, <kbd>⌘/Ctrl+Z</kbd> undoes the last one</> : null}.</p>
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
