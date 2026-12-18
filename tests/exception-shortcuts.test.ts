import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../src/components/ui/logic";

/** The exceptions queue's keys are listed in the shortcut sheet; no key approves on its own (B22: a / r only choose, a reason and ⌘/Ctrl+Enter send). */
describe("exception shortcuts", () => {
  it("lists a (assign) and e (evidence); approval keys only choose and need a reason", () => {
    const keys = SHORTCUTS.map((s) => s.keys.join("+"));
    expect(keys).toEqual(expect.arrayContaining(["j", "k", "Enter", "a", "e"]));
    expect(SHORTCUTS.find((s) => s.keys[0] === "a")?.does).toMatch(/assign/i);
    expect(SHORTCUTS.find((s) => s.keys[0] === "e")?.does).toMatch(/evidence/i);
    expect(SHORTCUTS.find((s) => s.keys[0] === "n")?.does).toMatch(/note/i);
    const approvals = SHORTCUTS.filter((s) => /^Approvals:/.test(s.does));
    expect(approvals.map((s) => s.keys.join("+"))).toEqual(["a", "r", "⌘+Enter"]);
    expect(approvals.filter((s) => s.keys.length === 1).every((s) => /choose .* move to its reason/.test(s.does))).toBe(true);
  });
});
