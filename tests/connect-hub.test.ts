import { describe, expect, it } from "vitest";
import { connectCards, type Permission } from "@/lib/clearline/merchant/connect-hub";
import { deploymentGate } from "../src/middleware";
import { SETUP_STEPS } from "../src/server/db/onboarding-schema";

const PERMS: Record<string, readonly Permission[]> = {
  admin: ["read", "manage_members"], finance: ["read"], payment_ops: ["read"], approver: ["read"], viewer: ["read"],
};
const ids = (role: string, unscoped = true, setup = true) => connectCards((p) => PERMS[role].includes(p), { unscoped, setup }).map((c) => c.id);

describe("Connect hub", () => {
  it("an unscoped Admin on a deployment with Setup sees every source", () => {
    expect(ids("admin")).toEqual(["wallets", "files", "xero", "posting-rules", "policy"]);
  });
  // Step 12 finding (B38): the wallets card said "Add or change wallets in Setup", but Setup has no wallet step; the
  // receiving addresses come in with the provider report (each order's deposit address). It now says so and opens
  // Uploads, for every role that can read, on every deployment.
  it("the wallets card opens Uploads, where the deposit addresses come in, never a Setup step that does not exist", () => {
    const w = connectCards(() => true, { unscoped: true, setup: true }).find((c) => c.id === "wallets")!;
    expect(SETUP_STEPS as readonly string[]).not.toContain("wallets");
    expect(w.href).toBe("/control/merchant/uploads");
    expect(w.action).not.toMatch(/setup/i);
    expect(w.what).toMatch(/provider report/);
    expect(w.what).toMatch(/deposit address/);
  });
  it("every role sees every card, Setup or not, scoped or not", () => {
    for (const role of Object.keys(PERMS)) {
      expect(ids(role)).toEqual(["wallets", "files", "xero", "posting-rules", "policy"]);
      expect(ids(role, false, false)).toEqual(ids(role));
    }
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
