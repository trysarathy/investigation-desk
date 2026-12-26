/**
 * B226 (mockup 02-transactions footer, "‹ Prev 1 2 3 … 86 Next ›"): the page links under a paged list. Always the
 * first and last page, the current page and one either side; a gap of more than one page becomes "…" (a gap of
 * exactly one page shows that page, since "…" would hide no more than the number). Pages count from 1.
 */
export type PageItem = { kind: "page"; n: number; current: boolean } | { kind: "gap"; key: string };

export function pageItems(current: number, pages: number): PageItem[] {
  if (pages < 2) return [];
  const at = Math.min(Math.max(1, Math.trunc(current)), pages);
  const keep = new Set([1, pages, at - 1, at, at + 1].filter((n) => n >= 1 && n <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: PageItem[] = [];
  let prev = 0;
  for (const n of sorted) {
    if (n - prev === 2) out.push({ kind: "page", n: prev + 1, current: prev + 1 === at });
    else if (n - prev > 2) out.push({ kind: "gap", key: `gap-${prev}` });
    out.push({ kind: "page", n, current: n === at });
    prev = n;
  }
  return out;
}

/** "1–100 of 1471": the rows shown on this page of a list of `total`, `size` a page. */
export function shownRange(current: number, size: number, total: number): string {
  if (total <= 0) return "0 of 0";
  const from = (current - 1) * size + 1;
  return `${from}–${Math.min(current * size, total)} of ${total}`;
}
