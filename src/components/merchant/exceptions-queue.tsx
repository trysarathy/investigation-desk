"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { DataTable, StatusBadge, isTypingTarget, type Column } from "@/components/ui";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { groupByCause } from "@/lib/clearline/exception-inbox";

/**
 * The open-exceptions inbox: open exceptions grouped by cause (largest group first), each group a dense table over
 * the rows the server sent. Keyboard: j / k move, Enter opens, "a" opens the selected exception at its Owner
 * control, "e" opens it at "Attach evidence", "o" opens or closes the group holding the focus. There is no approve
 * shortcut: approving always takes a click and a confirmation. Display only: nothing here assigns anyone.
 */
export interface QueueRow {
  id: string; displayId: string; ruleId: string | null; orderId: string | null; ownerRole: string; ownerName: string | null; age: string; openedAt: string; reason: string; nextStep: string;
  evidenceCount: number; noteCount: number; status: string; pendingResolutionVersion: number | null;
}

export const exceptionHref = (id: string, part?: "assign" | "evidence") => `/control/merchant/exceptions/${encodeURIComponent(id)}${part ? `#${part}` : ""}`;
const open = (id: string, part?: "assign" | "evidence") => window.location.assign(exceptionHref(id, part));
const NOBODY = "No one assigned yet";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

const COLUMNS: Column<QueueRow>[] = [
  { id: "exception", header: "Exception", hideable: false, rowHeader: true, sortValue: (r) => r.displayId,
    cell: (r) => <><a href={exceptionHref(r.id)} data-exception-id={r.id} className={s.mono} title={`Stored id ${r.id}`}>{r.displayId}</a>{r.orderId ? <><br /><span className={s.small}>Payment <a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`} className={s.mono}>{r.orderId}</a></span></> : null}</> },
  { id: "owner", header: "Owner", hideable: false, sortValue: (r) => `${r.ownerRole} ${r.ownerName ?? ""}`, cell: (r) => <>{r.ownerRole}<br /><span className={r.ownerName ? s.small : `${s.small} ${s.muted}`}>{r.ownerName ?? NOBODY}</span></> },
  // oldest first when sorted descending by age: the opening instant sorts ascending
  { id: "age", header: "Age", hideable: false, sortValue: (r) => r.openedAt, cell: (r) => <span title={r.openedAt} className="tabular-nums">{r.age}</span> },
  { id: "reason", header: "Reason", hideable: false, sortValue: (r) => r.reason, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.reason}>{r.reason}</span> },
  { id: "next", header: "Next step", hideable: false, sortValue: (r) => r.nextStep, className: m.wrapCell, cell: (r) => <span className={m.clamp2} title={r.nextStep}>{r.nextStep}</span> },
  { id: "evidence", header: "Evidence", hideable: false, numeric: true, sortValue: (r) => r.evidenceCount,
    cell: (r) => <>{r.evidenceCount ? `${r.evidenceCount} attached` : <span className={s.muted}>None</span>}{r.noteCount ? <><br /><span className={s.small}>{r.noteCount} note{r.noteCount === 1 ? "" : "s"}</span></> : null}</> },
  { id: "status", header: "Status", hideable: false, sortValue: (r) => (r.pendingResolutionVersion ? 2 : r.status === "in_review" ? 1 : 0),
    cell: (r) => (r.pendingResolutionVersion
      ? <StatusBadge kind="needs_review" label={`Resolution v${r.pendingResolutionVersion} awaiting approval`} wrap />
      : <StatusBadge kind="exception" label={r.status === "in_review" ? "In review" : "Open"} />) },
];

const text = (r: QueueRow) => `${r.displayId} ${r.id} ${r.orderId ?? ""} ${r.ownerRole} ${r.ownerName ?? NOBODY} ${r.reason} ${r.nextStep}`.toLowerCase();

export function ExceptionsQueue({ rows }: { rows: QueueRow[] }) {
  const [query, setQuery] = useState("");
  const all = useMemo(() => groupByCause(rows), [rows]);
  // a short inbox opens every group; a long one starts as a list of causes to scan, each opened on demand
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(rows.length <= 25 ? all.map((g) => g.cause.key) : []));
  useEffect(() => { // arriving from the daily report's "Needs your attention" at #cause-<key> opens that group
    const k = window.location.hash.startsWith("#cause-") ? window.location.hash.slice(7) : "";
    if (k && all.some((g) => g.cause.key === k)) setExpanded((x) => new Set(x).add(k));
  }, [all]);
  const q = query.trim().toLowerCase();
  const groups = useMemo(() => (q ? groupByCause(rows.filter((r) => text(r).includes(q))) : all), [q, rows, all]);
  const toggle = (k: string) => setExpanded((x) => { const n = new Set(x); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target as HTMLElement)) return;
    if (e.key === "o") {
      const g = (e.target as HTMLElement).closest<HTMLElement>("[data-cause]");
      if (!g) return;
      e.preventDefault();
      toggle(g.dataset.cause!);
      g.querySelector<HTMLElement>("button[aria-expanded]")?.focus();
      return;
    }
    if (e.key !== "a" && e.key !== "e") return;
    const tr = (e.target as HTMLElement).closest("tr");
    const id = tr?.querySelector<HTMLElement>("[data-exception-id]")?.dataset.exceptionId;
    if (!id) return;
    e.preventDefault();
    open(id, e.key === "a" ? "assign" : "evidence");
  };
  const shown = groups.reduce((a, g) => a + g.rows.length, 0);
  return (
    <div role="region" aria-label="Open exceptions table" onKeyDown={onKeyDown} aria-describedby="queue-keys">
      <div className={m.inboxTools}>
        <input className={s.input} type="search" aria-label="Filter open exceptions" placeholder="Filter by id, payment, owner or reason…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className={s.small} aria-live="polite">{q ? `${shown} of ${rows.length} match` : `${plural(groups.length, "cause")} · ${plural(rows.length, "exception")}`}</span>
      </div>
      <p id="queue-keys" className={m.keysHint}>Keys: <kbd>j</kbd> <kbd>k</kbd> move · <kbd>Enter</kbd> opens · <kbd>a</kbd> assign · <kbd>e</kbd> add evidence · <kbd>o</kbd> open or close a group</p>
      {groups.length === 0 ? <div className={m.empty} role="status">No open exception matches &ldquo;{query}&rdquo;.</div> : (
        <ul className={m.groups}>
          {groups.map((g) => {
            const k = g.cause.key, isOpen = !!q || expanded.has(k), body = `cause-${k}-rows`;
            const awaiting = g.rows.filter((r) => r.pendingResolutionVersion).length;
            return (
              <li key={k} className={m.group} data-cause={k} id={`cause-${k}`} data-testid="exception-group">
                <h3 className={m.groupTitle}>
                  <button type="button" className={m.groupToggle} aria-expanded={isOpen} aria-controls={body} onClick={() => toggle(k)}>
                    <span className={m.groupChevron} aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
                    <span className={m.groupLabel}>{g.cause.label}</span>
                    <span className={m.groupCount}>{plural(g.rows.length, g.noun)}</span>
                  </button>
                </h3>
                <p className={m.groupMeta}>
                  <span>Team: {g.teams.join(" and ")}</span>
                  <span>Oldest: {g.rows[0].age}</span>
                  <span>{g.assigned === 0 ? NOBODY : `Assigned: ${g.assigned} of ${g.rows.length}`}</span>
                  {awaiting ? <span><StatusBadge kind="needs_review" label={`${awaiting} awaiting approval`} /></span> : null}
                </p>
                <p className={m.groupNext}><strong>Next step:</strong> {g.nextStep}</p>
                {isOpen ? (
                  <div id={body}>
                    <DataTable rows={g.rows} columns={COLUMNS} rowKey={(r) => r.id} label={`${g.cause.label}: open exceptions`} onOpen={(r) => open(r.id)} filterable={false}
                      virtualizeAbove={300} rowHeight={64} rowTestId={() => "exception-row"} />
                    <details className={m.tech}>
                      <summary>Technical detail</summary>
                      <p className={s.small}>Rule: <span className={s.mono}>{g.ruleIds.join(", ")}</span></p>
                      <p className={s.small}>Display id → stored id: <span className={s.mono}>{g.rows.map((r) => `${r.displayId} = ${r.id}`).join(" · ")}</span></p>
                    </details>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * On an exception page: "a" moves to the Owner control, "e" to the evidence form; arriving with #assign or #evidence
 * (from the queue's keys) does the same. Ignored while typing.
 */
function focusPart(part: string) {
  const el = part === "assign" ? document.querySelector<HTMLElement>("#assign select") : part === "evidence" ? document.querySelector<HTMLElement>("#evidence textarea") : null;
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
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

export interface ReviewRow { orderId: string; owner: string; reason: string; nextStep: string }
const REVIEW_COLUMNS: Column<ReviewRow>[] = [
  { id: "payment", header: "Payment", hideable: false, rowHeader: true, sortValue: (r) => r.orderId, cell: (r) => <a href={`/control/merchant/payments/${encodeURIComponent(r.orderId)}`} className={s.mono}>{r.orderId}</a> },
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
