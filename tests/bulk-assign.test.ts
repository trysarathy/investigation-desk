/** v3 Step 8 (master prompt §10 screen 5): bulk re-assign with a preview first and an undo after. */
import { describe, expect, it } from "vitest";
import { isUndoKey, planBulkAssign, undoPlan, type BulkRow } from "../src/lib/clearline/merchant/bulk-assign";

const rows: BulkRow[] = [
  { id: "EX-1", ownerUserId: null, ownerName: null },
  { id: "EX-2", ownerUserId: "u-ana", ownerName: "Ana" },
  { id: "EX-3", ownerUserId: "u-ben", ownerName: "Ben" },
  { id: "EX-4", ownerUserId: "u-gone", ownerName: null },
];
const ana = { userId: "u-ana", name: "Ana" };

describe("planBulkAssign", () => {
  it("previews every change with the previous owner, skips what would not change, in queue order", () => {
    const p = planBulkAssign(rows, ["EX-3", "EX-1", "EX-2"], ana);
    expect(p.changes.map((c) => [c.id, c.from.name, c.to.name])).toEqual([["EX-1", null, "Ana"], ["EX-3", "Ben", "Ana"]]);
    expect(p.skipped).toEqual([{ id: "EX-2", why: "already owned by Ana" }]);
    expect(p.summary).toBe("Assign 2 exceptions to Ana; 1 unchanged. Nothing is resolved or approved.");
  });
  it("an id no longer in the list is skipped with a reason, never sent", () => {
    const p = planBulkAssign(rows, ["EX-9", "EX-1"], ana);
    expect(p.changes.map((c) => c.id)).toEqual(["EX-1"]);
    expect(p.skipped).toEqual([{ id: "EX-9", why: "not in this list any more (resolved or filtered out)" }]);
  });
  it("unassigning and nothing-to-do say so plainly", () => {
    expect(planBulkAssign(rows, ["EX-2"], { userId: null, name: null }).summary).toBe("Assign 1 exception to nobody (unassigned). Nothing is resolved or approved.");
    expect(planBulkAssign(rows, ["EX-2"], ana).summary).toBe("Nothing to change: 1 selected, none would change owner.");
    expect(planBulkAssign(rows, [], ana).changes).toEqual([]);
  });
});

describe("undoPlan", () => {
  it("puts every changed exception back to exactly its previous owner, including a former member and unassigned", () => {
    const p = planBulkAssign(rows, ["EX-1", "EX-3", "EX-4"], ana);
    const u = undoPlan(p);
    expect(u.changes.map((c) => [c.id, c.to.userId])).toEqual([["EX-1", null], ["EX-3", "u-ben"], ["EX-4", "u-gone"]]);
    expect(u.summary).toBe("Undo: put 3 exceptions back to their previous owners.");
    // undo of the undo is the original plan
    expect(undoPlan(u).changes).toEqual(p.changes);
  });
});

describe("isUndoKey", () => {
  it("⌘Z or Ctrl+Z outside a text field; not Shift (redo), Alt, both modifiers, or while typing", () => {
    expect(isUndoKey({ key: "z", metaKey: true }, false)).toBe(true);
    expect(isUndoKey({ key: "z", ctrlKey: true }, false)).toBe(true);
    expect(isUndoKey({ key: "z", metaKey: true, shiftKey: true }, false)).toBe(false);
    expect(isUndoKey({ key: "z", ctrlKey: true, altKey: true }, false)).toBe(false);
    expect(isUndoKey({ key: "z", ctrlKey: true, metaKey: true }, false)).toBe(false);
    expect(isUndoKey({ key: "z" }, false)).toBe(false);
    expect(isUndoKey({ key: "z", ctrlKey: true }, true)).toBe(false);
  });
});
