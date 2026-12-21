import { describe, expect, it } from "vitest";
import type { AppRole } from "@/server/authz";
import { gettingStartedSteps, type StartFacts } from "@/server/getting-started";

const none: StartFacts = { entities: 0, wallets: 0, preparers: 0, approvers: 0, orderFiles: 0, providerFiles: 0, runs: 0, decisions: 0 };
const steps = (f: StartFacts, mfa = false, role: AppRole = "admin") => gettingStartedSteps(f, mfa, role);
const state = (f: StartFacts, key: string, mfa = false) => steps(f, mfa).find((s) => s.key === key)!.state;

describe("getting-started checklist", () => {
  it("a brand-new workspace: add the company is next, everything else to do", () => {
    expect(steps(none, true).map((s) => `${s.key}:${s.state}`)).toEqual(["entity:next", "wallets:todo", "team:todo", "mfa:todo", "invoices:todo", "run:todo", "review:todo"]);
  });
  it("wallets come after the company; a provider report already in makes the wallet list unnecessary", () => {
    expect(state({ ...none, entities: 1 }, "wallets")).toBe("next");
    expect(state({ ...none, entities: 1, wallets: 2 }, "wallets")).toBe("done");
    expect(state({ ...none, entities: 1, providerFiles: 1 }, "wallets")).toBe("done");
    expect(state({ ...none, entities: 1, wallets: null, providerFiles: null }, "wallets")).toBe("unknown");
  });
  it("one of Finance and Approver is not enough", () => {
    const f = { ...none, entities: 1, wallets: 1 };
    expect(state({ ...f, preparers: 1 }, "team")).toBe("next");
    expect(state({ ...f, approvers: 1 }, "team")).toBe("next");
    expect(state({ ...f, preparers: 1, approvers: 1 }, "team")).toBe("done");
  });
  it("invoices are enough: a provider export is not required", () => {
    const f = { ...none, entities: 1, wallets: 1, preparers: 1, approvers: 1 };
    expect(state(f, "invoices")).toBe("next");
    expect(state({ ...f, orderFiles: 1 }, "invoices")).toBe("done");
    expect(state({ ...f, orderFiles: 1 }, "run")).toBe("next");
    expect(state({ ...f, providerFiles: 1 }, "invoices")).toBe("next");
  });
  it("a fact the member's role cannot read shows as not visible, never as undone, and is not next", () => {
    const f = { ...none, entities: 1, wallets: 1, preparers: null, approvers: 1 };
    expect(state(f, "team")).toBe("unknown");
    expect(state(f, "mfa")).toBe("done");
    expect(state(f, "invoices")).toBe("next");
  });
  it("says which steps the member's own role may do: an Admin never uploads, Finance never manages access", () => {
    const mine = (role: AppRole) => steps(none, false, role).filter((s) => s.mine).map((s) => s.key);
    expect(mine("admin")).toEqual(["entity", "wallets", "team", "mfa", "review"]);
    expect(mine("finance")).toEqual(["mfa", "invoices", "run", "review"]);
    expect(mine("viewer")).toEqual(["mfa", "review"]);
  });
  it("everything done", () => {
    expect(steps({ entities: 1, wallets: 1, preparers: 2, approvers: 1, orderFiles: 1, providerFiles: 0, runs: 3, decisions: 1 }).every((s) => s.state === "done")).toBe(true);
  });
});
