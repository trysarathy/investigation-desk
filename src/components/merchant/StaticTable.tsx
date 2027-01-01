"use client";

import type { ReactNode } from "react";
import { DataTable, type Column, type SortValue } from "@/components/ui";

/**
 * A <DataTable> fed from a server component: the cells are rendered on the server (links, badges, exact amounts)
 * and passed as React nodes, with plain sort and filter values beside them. The client adds sort, filter, column hide,
 * the sticky header and keyboard row navigation over the rows already loaded; nothing is fetched again.
 */
export interface StaticColumn {
  id: string;
  header: string;
  numeric?: boolean;
  /** Sortable when the rows carry a sort value for this column. */
  sortable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
  rowHeader?: boolean;
  className?: string;
}

export interface StaticRow {
  key: string;
  testId?: string;
  cells: Record<string, ReactNode>;
  /** Exact sort values (decimal strings sort exactly), also the filter text when no `filter` is given. */
  sort?: Record<string, string | number | null>;
  /** Extra filter text for the row. */
  filter?: string;
}

export function StaticTable({ columns, rows, label, caption, filterable, filterLabel, emptyText, initialSort, pageSize, testId, columnsKey, columnsSlotId, searchSlotId, countNoun }: {
  columns: StaticColumn[]; rows: StaticRow[]; label?: string; caption?: ReactNode; filterable?: boolean; filterLabel?: string; emptyText?: ReactNode;
  initialSort?: { id: string; dir: "asc" | "desc" }; pageSize?: number; testId?: string;
  /** Keep the columns a person shows or hides in this browser under this key (B137, B185). */
  columnsKey?: string;
  /** B334: put the Columns menu in this element (the page's filter row), as Transactions and Exceptions do. */
  columnsSlotId?: string;
  /** B349: put the search box at the start of this element (the page's filter row), as Exceptions does (B348). */
  searchSlotId?: string;
  /** B367: what one row is ("line", "lines"), for the count beside the search box. */
  countNoun?: readonly [string, string];
}) {
  const cols: Column<StaticRow>[] = columns.map((c) => ({
    id: c.id,
    header: c.header,
    numeric: c.numeric,
    hideable: c.hideable,
    defaultHidden: c.defaultHidden,
    rowHeader: c.rowHeader,
    className: c.className,
    cell: (r) => r.cells[c.id] ?? null,
    sortValue: c.sortable ? (r): SortValue => r.sort?.[c.id] ?? null : undefined,
    filterValue: (r) => `${r.sort?.[c.id] ?? ""}${c.id === columns[0].id && r.filter ? ` ${r.filter}` : ""}`,
  }));
  return (
    <DataTable rows={rows} columns={cols} rowKey={(r) => r.key} rowTestId={(r) => r.testId} label={label} caption={caption}
      filterable={filterable} filterLabel={filterLabel} emptyText={emptyText} initialSort={initialSort} pageSize={pageSize} data-testid={testId} virtualizeAbove={Infinity} columnsKey={columnsKey} columnsSlotId={columnsSlotId} searchSlotId={searchSlotId} countNoun={countNoun} />
  );
}
