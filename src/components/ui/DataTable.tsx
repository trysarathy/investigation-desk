"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { columnsMenuHome, filterRows, isTypingTarget, pageOf, readHiddenColumns, sortRows, windowRange, type SortDir, type SortValue } from "./logic";
import { IconColumns, IconSort } from "./icons";
import u from "./ui.module.css";

export interface Column<T> {
  /** Stable id (used for sort state and the column menu). */
  id: string;
  /** Header content: keep the page's existing header text, which tests read. */
  header: ReactNode;
  /** Plain-text name for the column menu when `header` is not a string. */
  headerText?: string;
  cell: (row: T) => ReactNode;
  /** Makes the column sortable (exact for decimal strings and bigints). */
  sortValue?: (row: T) => SortValue;
  /** Text this column contributes to the filter box (default: the sortValue as text). */
  filterValue?: (row: T) => string;
  /** Right-aligned with tabular figures (amounts, counts). */
  numeric?: boolean;
  /** false keeps the column out of the hide menu (default true). */
  hideable?: boolean;
  defaultHidden?: boolean;
  /** Extra class on th and td. */
  className?: string;
  /** Header cell of the row (th scope="row") instead of td. */
  rowHeader?: boolean;
}

export interface DataTableProps<T> {
  rows: readonly T[];
  columns: readonly Column<T>[];
  rowKey: (row: T) => string;
  /** The table's caption (visible). Or `label` for an accessible name without a visible caption. */
  caption?: ReactNode;
  label?: string;
  /** Enter on a row (and a click on an empty part of it) opens it: a URL to navigate to, or a callback. */
  rowHref?: (row: T) => string | null | undefined;
  onOpen?: (row: T) => void;
  /** Quick actions shown when a row is hovered or focused (the column has a screen-reader header "Actions"). */
  rowActions?: (row: T) => ReactNode;
  /** Show a filter box over the loaded rows (default true). */
  filterable?: boolean;
  filterLabel?: string;
  initialSort?: { id: string; dir: SortDir };
  /** Window the rows when there are more than this (default 200). Infinity renders every row. */
  virtualizeAbove?: number;
  /** Fixed row height in px for windowing (default 32, the --cl-row-h token). */
  rowHeight?: number;
  /** Scroll height of a windowed table (default 600 px). */
  maxHeight?: number;
  /** Show this many rows per page, with Previous and Next (sort and filter still cover every row). Default: no pages. */
  pageSize?: number;
  emptyText?: ReactNode;
  /** Keep the columns a person hides in this browser under this key (per screen, organisation and person). */
  columnsKey?: string;
  /** B367: what one row is, singular and plural, for the count beside the filter (default "row", "rows"). */
  countNoun?: readonly [string, string];
  /** Put the Columns menu in the page's element with this id (e.g. the filter row), not the table's tools row (B227). */
  columnsSlotId?: string;
  /** Put the search box at the start of the page's element with this id (e.g. the filter row), as mockup 05 (B348). */
  searchSlotId?: string;
  className?: string;
  "data-testid"?: string;
  rowTestId?: (row: T) => string | undefined;
}

/**
 * A dense, accessible data table: a real <table> (th scope="col"), sticky header, client-side sort (aria-sort) and
 * filter on the rows already loaded, a column hide menu, hover quick actions, keyboard row navigation (j / k move,
 * Enter opens), and windowing above `virtualizeAbove` rows (fixed row height plus spacer rows) so 10,000 rows scroll.
 */
/** "1 row", "12 rows": the count beside every table's filter. B367: `noun` names what a row is ("line", "lines"). */
export const rowCount = (n: number, noun: readonly [string, string] = ["row", "rows"]): string => `${n.toLocaleString("en-US")} ${n === 1 ? noun[0] : noun[1]}`;

export function DataTable<T>(props: DataTableProps<T>) {
  const { rows, columns, rowKey, caption, label, rowHref, onOpen, rowActions, filterable = true, filterLabel = "Filter rows", initialSort,
    virtualizeAbove = 200, rowHeight = 32, maxHeight = 600, pageSize, emptyText = "No rows.", columnsKey, columnsSlotId, searchSlotId, className, rowTestId, countNoun } = props;
  const router = useRouter();
  const id = useId();
  const [sort, setSort] = useState<{ id: string; dir: SortDir } | null>(initialSort ?? null);
  const [query, setQuery] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(columns.filter((c) => c.defaultHidden).map((c) => c.id)));
  const [menuOpen, setMenuOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pageAt, setPageAt] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(maxHeight);
  const scroller = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<{ looked: boolean; el: HTMLElement | null }>({ looked: false, el: null });
  useEffect(() => { setSlot({ looked: true, el: columnsSlotId ? document.getElementById(columnsSlotId) : null }); }, [columnsSlotId]);
  const [searchSlot, setSearchSlot] = useState<{ looked: boolean; el: HTMLElement | null }>({ looked: false, el: null });
  useEffect(() => { setSearchSlot({ looked: true, el: searchSlotId ? document.getElementById(searchSlotId) : null }); }, [searchSlotId]);

  // read after the first render, so the server's HTML and the first client render agree; a blocked store keeps the defaults
  const hideableIds = useMemo(() => columns.filter((c) => c.hideable !== false).map((c) => c.id).join(" "), [columns]);
  useEffect(() => {
    if (!columnsKey) return;
    try { const kept = readHiddenColumns(localStorage.getItem(columnsKey), hideableIds.split(" "), columns.length); if (kept) setHidden(kept); } catch { /* defaults */ }
  }, [columnsKey, hideableIds, columns.length]);
  const toggleColumn = (colId: string) => setHidden((h) => {
    const n = new Set(h); if (n.has(colId)) n.delete(colId); else n.add(colId);
    if (columnsKey) try { localStorage.setItem(columnsKey, JSON.stringify([...n])); } catch { /* this browser does not keep it */ }
    return n;
  });
  const visible = columns.filter((c) => !hidden.has(c.id));
  const filterText = useCallback((r: T) => columns.map((c) => (c.filterValue ? c.filterValue(r) : c.sortValue ? String(c.sortValue(r) ?? "") : "")).join(" "), [columns]);
  const all = useMemo(() => {
    const f = filterable && query ? filterRows(rows, filterText, query) : [...rows];
    const col = sort ? columns.find((c) => c.id === sort.id) : undefined;
    return col?.sortValue ? sortRows(f, col.sortValue, sort!.dir) : f;
  }, [rows, query, sort, columns, filterable, filterText]);
  const paged = useMemo(() => (pageSize ? pageOf(all, pageAt, pageSize) : null), [all, pageAt, pageSize]);
  const shown = paged ? paged.rows : all;
  // a new order or a new search starts again from the first page
  useEffect(() => { setPageAt(0); }, [query, sort]);
  const turn = (to: number) => { setPageAt(to); setActive(-1); if (scroller.current) scroller.current.scrollTop = 0; };

  const windowed = shown.length > virtualizeAbove;
  const range = windowed ? windowRange(shown.length, scrollTop, viewport, rowHeight) : { start: 0, end: shown.length, before: 0, after: 0 };

  useEffect(() => {
    if (!windowed || !scroller.current) return;
    const el = scroller.current;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => setViewport(el.clientHeight)) : null;
    ro?.observe(el);
    setViewport(el.clientHeight);
    return () => ro?.disconnect();
  }, [windowed]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  useEffect(() => { setActive((a) => (a >= shown.length ? shown.length - 1 : a)); }, [shown.length]);

  const open = (r: T) => {
    if (onOpen) return onOpen(r);
    const href = rowHref?.(r);
    if (href) router.push(href);
  };

  const focusRow = (i: number) => {
    setActive(i);
    const el = scroller.current;
    if (windowed && el) {
      const top = i * rowHeight;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
    }
    requestAnimationFrame(() => (document.getElementById(`${id}-r${i}`) as HTMLElement | null)?.focus({ preventScroll: !windowed ? false : true }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target as HTMLElement)) return;
    if (!shown.length) return;
    if (e.key === "j" || e.key === "ArrowDown" && (e.target as HTMLElement).tagName === "TR") { e.preventDefault(); focusRow(Math.min(shown.length - 1, active + 1)); }
    else if (e.key === "k" || e.key === "ArrowUp" && (e.target as HTMLElement).tagName === "TR") { e.preventDefault(); focusRow(Math.max(0, active - 1)); }
    else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "TR" && active >= 0) { e.preventDefault(); open(shown[active]); }
  };

  const toggleSort = (c: Column<T>) => setSort((s) => (s?.id === c.id ? { id: c.id, dir: s.dir === "asc" ? "desc" : "asc" } : { id: c.id, dir: c.numeric ? "desc" : "asc" }));
  const hideable = columns.filter((c) => c.hideable !== false);
  const span = visible.length + (rowActions ? 1 : 0);
  const name = (c: Column<T>) => c.headerText ?? (typeof c.header === "string" ? c.header : c.id);

  const home = columnsMenuHome(columnsSlotId, slot.looked, !!slot.el);
  const searchHome = filterable ? columnsMenuHome(searchSlotId, searchSlot.looked, !!searchSlot.el) : "table";
  const countText = query ? `${all.length} of ${rowCount(rows.length, countNoun)}` : rowCount(rows.length, countNoun);
  const search = <input className={u.input} type="search" aria-label={filterLabel} placeholder={`${filterLabel}…`} value={query} onChange={(e) => setQuery(e.target.value)} />;
  // the tools row stays unless both its search and its Columns menu went to the page's filter row
  const toolsRow = (filterable && searchHome !== "slot") || (hideable.length > 0 && home === "table");
  const columnsMenu = (
    <div className={u.menuWrap} ref={menuRef}>
      <button type="button" className={u.button} aria-expanded={menuOpen} aria-controls={`${id}-cols`} onClick={() => setMenuOpen((o) => !o)} onKeyDown={(e) => { if (e.key === "Escape") setMenuOpen(false); }}><IconColumns /> Columns</button>
      {menuOpen ? (
        <div className={u.menu} id={`${id}-cols`} role="group" aria-label="Show columns" onKeyDown={(e) => { if (e.key === "Escape") setMenuOpen(false); }}>
          {hideable.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={!hidden.has(c.id)} disabled={!hidden.has(c.id) && visible.length === 1}
                onChange={() => toggleColumn(c.id)} />
              {name(c)}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className={[u.dt, className ?? ""].filter(Boolean).join(" ")} data-testid={props["data-testid"]} onKeyDown={onKeyDown}>
      {toolsRow ? (
        <div className={u.dtTools} data-dt-tools="">
          {filterable && searchHome === "table" ? search : <span />}
          <span className={u.dtCount} aria-live="polite" data-dt-count="">{countText}</span>
          {hideable.length > 0 && home === "table" ? columnsMenu : null}
        </div>
      ) : null}
      {/* B348: in the filter row the box has no visible count beside it (mockup 05); the count is still announced */}
      {searchHome === "slot" && searchSlot.el ? createPortal(<>{search}<span className={u.srOnly} aria-live="polite">{countText}</span></>, searchSlot.el) : null}
      {hideable.length > 0 && home === "slot" && slot.el ? createPortal(columnsMenu, slot.el) : null}
      <div className={u.scroller} ref={scroller} style={windowed ? { maxHeight, overflowY: "auto" } : undefined} onScroll={windowed ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}>
        <table className={u.table} aria-label={caption ? undefined : label} aria-rowcount={windowed ? shown.length + 1 : undefined} data-windowed={windowed ? "true" : undefined}>
          {caption ? <caption>{caption}</caption> : null}
          <thead>
            <tr>
              {visible.map((c) => {
                const dir = sort?.id === c.id ? sort.dir : null;
                return (
                  <th key={c.id} scope="col" className={[c.numeric ? u.right : "", c.className ?? ""].filter(Boolean).join(" ")} aria-sort={c.sortValue ? (dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none") : undefined}>
                    {c.sortValue ? <button type="button" className={u.sortButton} onClick={() => toggleSort(c)}>{c.header}<span className={u.sortIcon} data-sorted={dir ? "" : undefined}><IconSort dir={dir ?? "none"} /></span></button> : c.header}
                  </th>
                );
              })}
              {rowActions ? <th scope="col" className={u.actionsCell}><span className={u.srOnly}>Actions</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? <tr><td colSpan={span} className={u.empty}>{emptyText}</td></tr> : null}
            {range.before > 0 ? <tr className={u.spacer} aria-hidden="true"><td colSpan={span} style={{ height: range.before }} /></tr> : null}
            {shown.slice(range.start, range.end).map((r, k) => {
              const i = range.start + k;
              return (
                <tr key={rowKey(r)} id={`${id}-r${i}`} tabIndex={active === i || (active < 0 && i === 0) ? 0 : -1} className={[u.row, active === i ? u.rowActive : ""].filter(Boolean).join(" ")}
                  style={windowed ? { height: rowHeight } : undefined} aria-rowindex={windowed ? i + 2 : undefined} data-testid={rowTestId?.(r)}
                  onFocus={(e) => { if (e.target === e.currentTarget) setActive(i); }}
                  onClick={(e) => { if ((rowHref || onOpen) && e.target === e.currentTarget) open(r); }}>
                  {visible.map((c) => {
                    const cls = [c.numeric ? u.right : "", c.className ?? ""].filter(Boolean).join(" ") || undefined;
                    return c.rowHeader ? <th key={c.id} scope="row" className={cls}>{c.cell(r)}</th> : <td key={c.id} className={cls}>{c.cell(r)}</td>;
                  })}
                  {rowActions ? <td className={u.actionsCell}><span className={u.actions}>{rowActions(r)}</span></td> : null}
                </tr>
              );
            })}
            {range.after > 0 ? <tr className={u.spacer} aria-hidden="true"><td colSpan={span} style={{ height: range.after }} /></tr> : null}
          </tbody>
        </table>
      </div>
      {paged && paged.pages > 1 ? (
        <nav className={u.pager} aria-label={`Pages of ${label ?? "the table"}`} data-testid="table-pager">
          <span className={u.dtCount} aria-live="polite">{paged.label}</span>
          <button type="button" className={u.button} disabled={paged.page === 0} onClick={() => turn(paged.page - 1)}>Previous</button>
          <span className={u.dtCount}>Page {paged.page + 1} of {paged.pages}</span>
          <button type="button" className={u.button} disabled={paged.page === paged.pages - 1} onClick={() => turn(paged.page + 1)}>Next</button>
        </nav>
      ) : null}
    </div>
  );
}
