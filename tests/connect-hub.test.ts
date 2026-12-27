import { describe, expect, it } from "vitest";
import { connectCards, type Permission } from "@/lib/clearline/merchant/connect-hub";
import { deploymentGate } from "../src/middleware";

const PERMS: Record<string, readonly Permission[]> = {
  admin: ["read", "manage_members"], finance: ["read"], payment_ops: ["read"], approver: ["read"], viewer: ["read"],
};
const ids = (role: string, unscoped = true, setup = true) => connectCards((p) => PERMS[role].includes(p), { unscoped, setup }).map((c) => c.id);

describe("Connect hub", () => {
  it("an unscoped Admin on a deployment with Setup sees every source", () => {
    expect(ids("admin")).toEqual(["wallets", "files", "offchain", "xero", "posting-rules", "policy"]);
  });
  // B38 sent people to Uploads because there was no wallet list; the v4 Wallets screen is that list (B79)
  it("the wallets card opens the Wallets screen and says where addresses come from", () => {
    const w = connectCards(() => true, { unscoped: true, setup: true }).find((c) => c.id === "wallets")!;
    expect(w.href).toBe("/control/merchant/wallets");
    expect(w.what).toMatch(/provider report/);
    expect(w.what).toMatch(/deposit address/);
  });
  it("every role sees every card, Setup or not, scoped or not", () => {
    for (const role of Object.keys(PERMS)) {
      expect(ids(role)).toEqual(["wallets", "files", "offchain", "xero", "posting-rules", "policy"]);
      expect(ids(role, false, false)).toEqual(ids(role));
    }
  });
  it("B246: custodian and exchange files open Wallets > Custodian, and an Auditor (who cannot see that tab) gets no card", () => {
    const c = connectCards(() => true, { unscoped: true, setup: true }).find((x) => x.id === "offchain")!;
    expect(c.href).toBe("/control/merchant/wallets?tab=custodian");
    expect(c.what).toMatch(/no key/);
    expect(connectCards(() => true, { unscoped: true, setup: true, offchain: false }).map((x) => x.id)).not.toContain("offchain");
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
