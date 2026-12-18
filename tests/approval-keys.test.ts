/** v3 Step 8 (master prompt §3 WOW 4): approvals keyboard. A key chooses; only a reason plus ⌘/Ctrl+Enter sends. */
import { describe, expect, it } from "vitest";
import { approvalKeyAction, intentHint } from "../src/components/merchant/approval-keys";

describe("approvalKeyAction", () => {
  it("outside a text field: j/k move, a/r choose, nothing sends", () => {
    expect(approvalKeyAction({ key: "j" }, false)).toBe("next");
    expect(approvalKeyAction({ key: "k" }, false)).toBe("prev");
    expect(approvalKeyAction({ key: "a" }, false)).toBe("approve");
    expect(approvalKeyAction({ key: "r" }, false)).toBe("reject");
    expect(approvalKeyAction({ key: "Enter", metaKey: true }, false)).toBeNull();
    expect(approvalKeyAction({ key: "a", metaKey: true }, false)).toBeNull();
    expect(approvalKeyAction({ key: "r", ctrlKey: true }, false)).toBeNull();
    expect(approvalKeyAction({ key: "a", altKey: true }, false)).toBeNull();
  });
  it("in the reason field: letters type, only ⌘/Ctrl+Enter sends, Esc steps back", () => {
    for (const key of ["a", "r", "j", "k", "Enter"]) expect(approvalKeyAction({ key }, true)).toBeNull();
    expect(approvalKeyAction({ key: "Enter", metaKey: true }, true)).toBe("submit");
    expect(approvalKeyAction({ key: "Enter", ctrlKey: true }, true)).toBe("submit");
    expect(approvalKeyAction({ key: "Enter", ctrlKey: true, altKey: true }, true)).toBeNull();
    expect(approvalKeyAction({ key: "Escape" }, true)).toBe("cancel");
  });
  it("says which decision ⌘/Ctrl+Enter will send", () => {
    expect(intentHint("approve", "3")).toBe("Reason to approve version 3. ⌘/Ctrl+Enter sends the approval; Esc cancels.");
    expect(intentHint("reject", "3")).toMatch(/sends the rejection/);
  });
});
