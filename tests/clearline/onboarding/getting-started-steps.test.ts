import { describe, expect, it } from "vitest";
import { gettingStartedSteps, type StartFacts } from "@/server/getting-started";

const none: StartFacts = { entities: 0, preparers: 0, approvers: 0, orderFiles: 0, providerFiles: 0, runs: 0, decisions: 0 };
const states = (f: StartFacts, mfa = false) => gettingStartedSteps(f, mfa).map((s) => `${s.key}:${s.state}`);

describe("pilot getting-started checklist", () => {
  it("a brand-new self-serve workspace: create the entity is next, everything else to do", () => {
    expect(states(none, true)).toEqual(["entity:next", "team:todo", "mfa:todo", "files:todo", "run:todo", "approve:todo"]);
  });
  it("after the entity, inviting a Finance person and an Approver is next; one of them is not enough", () => {
    expect(states({ ...none, entities: 1, preparers: 1 })[1]).toBe("team:next");
    expect(states({ ...none, entities: 1, approvers: 1 })[1]).toBe("team:next");
    expect(states({ ...none, entities: 1, preparers: 1, approvers: 1 })[1]).toBe("team:done");
  });
  it("files need both orders and a provider export brought into reconciliation", () => {
    const f = { ...none, entities: 1, preparers: 1, approvers: 1, orderFiles: 1 };
    expect(states(f)[3]).toBe("files:next");
    expect(states({ ...f, providerFiles: 2 })[3]).toBe("files:done");
  });
  it("a fact the member's role cannot read shows as not visible, never as undone, and is not 'next'", () => {
    const s = states({ ...none, entities: 1, preparers: null, approvers: 1 });
    expect(s[1]).toBe("team:unknown");
    expect(s[2]).toBe("mfa:done");
    expect(s[3]).toBe("files:next");
  });
  it("everything done", () => {
    expect(gettingStartedSteps({ entities: 1, preparers: 2, approvers: 1, orderFiles: 1, providerFiles: 1, runs: 3, decisions: 1 }, false).every((s) => s.state === "done")).toBe(true);
  });
});
