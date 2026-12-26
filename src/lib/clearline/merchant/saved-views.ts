/**
 * v4 M3b saved views (mockup 05-exceptions "View: My queue", mockup 02-transactions "View: Default"): named filter
 * sets for a list screen. A view is only that screen's own filters, kept in this browser for this person and
 * organisation; it never holds rows and never widens what the server returns. Pure: the component does the storage.
 */
export type ViewScreen = "exceptions" | "transactions";
export interface SavedView { name: string; query: string }
interface Scheme { keys: readonly string[]; builtIns: readonly SavedView[]; dropped: Record<string, string> }

const SCHEMES: Record<ViewScreen, Scheme> = {
  // "status=open" is the Exceptions default tab, so a view never needs it
  exceptions: {
    keys: ["status", "type", "owner", "sla", "entity"],
    // B235 (mockup 05): "My queue" is the chip it shows, "Owner: Me, Unassigned" (owner=mine, B234)
    builtIns: [{ name: "All open", query: "" }, { name: "My queue", query: "owner=mine" }, { name: "Assigned to me", query: "owner=me" }, { name: "Unassigned", query: "owner=none" },
      { name: "Over target", query: "sla=over" }, { name: "Older than 2 days", query: "sla=2d" }],
    dropped: { status: "open" },
  },
  // the Transactions toolbar, the "+ Filter" panel and the status tabs (result / pending); never `page` or `open`
  transactions: {
    keys: ["result", "pending", "search", "network", "token", "wallet", "dateFrom", "dateTo", "entity", "difference", "batch", "minAge", "maxAge"],
    builtIns: [{ name: "Default", query: "" }, { name: "Needs review", query: "result=suggested_for_review" }, { name: "Exceptions older than 7 days", query: "result=exception&minAge=7" }],
    dropped: {},
  },
};
/** Exceptions keys, kept for older callers. */
export const VIEW_KEYS = SCHEMES.exceptions.keys;
export const builtInViews = (screen: ViewScreen = "exceptions"): readonly SavedView[] => SCHEMES[screen].builtIns;
export const BUILT_IN_VIEWS: readonly SavedView[] = SCHEMES.exceptions.builtIns;
const MAX_VIEWS = 20, MAX_NAME = 40, MAX_VALUE = 200;

/** The filters only, in one fixed order, so two equal views compare equal. Anything else in the address is dropped. */
export function viewQuery(raw: string, screen: ViewScreen = "exceptions"): string {
  const { keys, dropped } = SCHEMES[screen];
  const from = new URLSearchParams(raw), to = new URLSearchParams();
  for (const k of keys) { const v = from.get(k); if (v && v.length <= MAX_VALUE && dropped[k] !== v) to.set(k, v); }
  return to.toString();
}

/** What was stored, or nothing: a changed or broken value never breaks the page. */
export function readViews(stored: string | null, screen: ViewScreen = "exceptions"): SavedView[] {
  try {
    const v: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is SavedView => typeof x?.name === "string" && typeof x?.query === "string" && x.name.trim().length > 0 && x.name.length <= MAX_NAME)
      .slice(0, MAX_VIEWS).map((x) => ({ name: x.name, query: viewQuery(x.query, screen) }));
  } catch { return []; }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Saving under a name already used replaces that view; a built-in name is refused. */
export function addView(views: readonly SavedView[], rawName: string, query: string, screen: ViewScreen = "exceptions"): { views: SavedView[] } | { error: string } {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name || name.length > MAX_NAME) return { error: `Give the view a name of 1 to ${MAX_NAME} characters.` };
  if (builtInViews(screen).some((v) => same(v.name, name))) return { error: `"${name}" is a built-in view. Choose another name.` };
  const rest = views.filter((v) => !same(v.name, name));
  if (rest.length >= MAX_VIEWS) return { error: `You can keep ${MAX_VIEWS} views. Remove one first.` };
  return { views: [...rest, { name, query: viewQuery(query, screen) }] };
}
export const removeView = (views: readonly SavedView[], name: string): SavedView[] => views.filter((v) => !same(v.name, name));

/** The name on the button: the first view with exactly these filters. */
export const currentView = (views: readonly SavedView[], query: string, screen: ViewScreen = "exceptions"): string =>
  [...builtInViews(screen), ...views].find((v) => v.query === viewQuery(query, screen))?.name ?? "Custom";
