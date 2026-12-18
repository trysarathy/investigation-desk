import { describe, expect, it } from "vitest";
import { connectCards, type Permission } from "@/lib/clearline/merchant/connect-hub";
import { deploymentGate } from "../src/middleware";

const PERMS: Record<string, readonly Permission[]> = {
  admin: ["read", "manage_members"], finance: ["read"], payment_ops: ["read"], approver: ["read"], viewer: ["read"],
};
const ids = (role: string, unscoped = true, setup = true) => connectCards((p) => PERMS[role].includes(p), { unscoped, setup }).map((c) => c.id);

describe("Connect hub", () => {
  it("an unscoped Admin on a deployment with Setup sees every source", () => {
    expect(ids("admin")).toEqual(["wallets", "files", "xero", "posting-rules", "policy"]);
  });
  it("wallets are offered only where Setup exists and only to an unscoped Admin", () => {
    expect(ids("admin", false)).not.toContain("wallets");
    expect(ids("admin", true, false)).not.toContain("wallets");
    expect(ids("finance")).not.toContain("wallets");
  });
  it("every other role sees all but the wallets card", () => {
    expect(ids("payment_ops")).toEqual(["files", "xero", "posting-rules", "policy"]);
    expect(ids("viewer")).toEqual(ids("payment_ops"));
  });
  it("every card links to an existing page and says who acts, read only on chain", () => {
    const cards = connectCards(() => true, { unscoped: true, setup: true });
    for (const c of cards) { expect(c.href).toMatch(/^\/control\/merchant\//); expect(c.who.length).toBeGreaterThan(0); }
    expect(cards.find((c) => c.id === "wallets")!.what).toContain("never holds keys");
  });
  // Step 12 finding: the Connect page only exists on a pilot deployment (CLEARLINE_CONTROL_PILOT=1), and a pilot serves
  // only /control paths, so the old "Check a wallet first" card (/clearline/first-close) was a 404 for every role.
  it("every card links to a page the pilot deployment actually serves", () => {
    for (const setup of [true, false]) {
      for (const c of connectCards(() => true, { unscoped: true, setup })) {
        expect(deploymentGate(c.href, null, { CLEARLINE_CONTROL_PILOT: "1" }), c.href).toMatchObject({ action: "next" });
      }
    }
  });
});
