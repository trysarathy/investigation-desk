/**
 * v4 M3b (mockup 05-exceptions, "View: My queue"): named filter sets for the Exceptions screen. A view is only the
 * page's own filters, kept in this browser for this person and organisation; it never holds rows and never widens what
 * the server returns. Pure: the component does the storage.
 */
export const VIEW_KEYS = ["status", "type", "owner", "sla", "entity"] as const;
export interface SavedView { name: string; query: string }
export const BUILT_IN_VIEWS: readonly SavedView[] = [
  { name: "All open", query: "" }, { name: "My queue", query: "owner=me" }, { name: "Unassigned", query: "owner=none" }, { name: "Over target", query: "sla=over" },
];
const MAX_VIEWS = 20, MAX_NAME = 40, MAX_VALUE = 200;

/** The filters only, in one fixed order, so two equal views compare equal. Anything else in the address is dropped. */
export function viewQuery(raw: string): string {
  const from = new URLSearchParams(raw), to = new URLSearchParams();
  for (const k of VIEW_KEYS) { const v = from.get(k); if (v && v.length <= MAX_VALUE && !(k === "status" && v === "open")) to.set(k, v); }
  return to.toString();
}

/** What was stored, or nothing: a changed or broken value never breaks the page. */
export function readViews(stored: string | null): SavedView[] {
  try {
    const v: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is SavedView => typeof x?.name === "string" && typeof x?.query === "string" && x.name.trim().length > 0 && x.name.length <= MAX_NAME)
      .slice(0, MAX_VIEWS).map((x) => ({ name: x.name, query: viewQuery(x.query) }));
  } catch { return []; }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Saving under a name already used replaces that view; a built-in name is refused. */
export function addView(views: readonly SavedView[], rawName: string, query: string): { views: SavedView[] } | { error: string } {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name || name.length > MAX_NAME) return { error: `Give the view a name of 1 to ${MAX_NAME} characters.` };
  if (BUILT_IN_VIEWS.some((v) => same(v.name, name))) return { error: `"${name}" is a built-in view. Choose another name.` };
  const rest = views.filter((v) => !same(v.name, name));
  if (rest.length >= MAX_VIEWS) return { error: `You can keep ${MAX_VIEWS} views. Remove one first.` };
  return { views: [...rest, { name, query: viewQuery(query) }] };
}
export const removeView = (views: readonly SavedView[], name: string): SavedView[] => views.filter((v) => !same(v.name, name));

/** The name on the button: the first view with exactly these filters. */
export const currentView = (views: readonly SavedView[], query: string): string => [...BUILT_IN_VIEWS, ...views].find((v) => v.query === viewQuery(query))?.name ?? "Custom";
