/**
 * v3 Step 8 (master prompt §10 screen 5): bulk actions on the exceptions inbox, with a preview before anything is sent
 * and an undo after. Only re-assigning owners is bulk: resolving, writing off or approving always stays one exception at
 * a time with its own reason and four-eyes approval. Pure: the client turns a plan into the existing per-exception
 * assign requests (each with its own idempotency key and server checks).
 */

export interface BulkRow { id: string; ownerUserId: string | null; ownerName: string | null }
export interface Owner { userId: string | null; name: string | null }
export interface BulkChange { id: string; from: Owner; to: Owner }
export interface BulkPlan { changes: BulkChange[]; skipped: { id: string; why: string }[]; summary: string }

const who = (o: Owner) => o.name ?? (o.userId ? "a former member" : "nobody (unassigned)");

/** Every selected exception that would change owner, and every one that would not with the reason, in the queue's order. */
export function planBulkAssign(rows: BulkRow[], selected: readonly string[], to: Owner): BulkPlan {
  const pick = new Set(selected);
  const changes: BulkChange[] = [];
  const skipped: { id: string; why: string }[] = [];
  for (const r of rows) {
    if (!pick.has(r.id)) continue;
    pick.delete(r.id);
    if (r.ownerUserId === to.userId) skipped.push({ id: r.id, why: `already owned by ${who(to)}` });
    else changes.push({ id: r.id, from: { userId: r.ownerUserId, name: r.ownerName }, to });
  }
  for (const id of pick) skipped.push({ id, why: "not in this list any more (resolved or filtered out)" });
  const n = changes.length;
  const summary = n === 0 ? `Nothing to change: ${skipped.length} selected, none would change owner.`
    : `Assign ${n} exception${n === 1 ? "" : "s"} to ${who(to)}${skipped.length ? `; ${skipped.length} unchanged` : ""}. Nothing is resolved or approved.`;
  return { changes, skipped, summary };
}

/** The plan that puts every changed exception back to its previous owner. */
export function undoPlan(p: BulkPlan): BulkPlan {
  const changes = p.changes.map((c) => ({ id: c.id, from: c.to, to: c.from }));
  const n = changes.length;
  return { changes, skipped: [], summary: `Undo: put ${n} exception${n === 1 ? "" : "s"} back to ${n === 1 ? "its" : "their"} previous owner${n === 1 ? "" : "s"}.` };
}

/** ⌘/Ctrl+Z (not with Shift or Alt, which mean redo or something else), outside a text field, asks for the undo. */
export function isUndoKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }, typing: boolean) {
  return !typing && (e.key === "z" || e.key === "Z") && (!!e.metaKey !== !!e.ctrlKey) && !e.shiftKey && !e.altKey;
}
