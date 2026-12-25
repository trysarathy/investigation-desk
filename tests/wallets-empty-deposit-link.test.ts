import { describe, expect, it } from "vitest";
import { depositLinkWhenNoneListed } from "../src/lib/clearline/merchant/wallets-view";

// B202: "Your wallets" empty is not a dead end when payments already arrived on deposit addresses
describe("depositLinkWhenNoneListed", () => {
  it("links the Deposit addresses tab with its count when no wallet is listed", () => {
    expect(depositLinkWhenNoneListed(0, 104)).toEqual({ href: "?tab=deposit", text: "See the 104 deposit addresses payments arrived on." });
    expect(depositLinkWhenNoneListed(0, 1)).toEqual({ href: "?tab=deposit", text: "See the 1 deposit address payments arrived on." });
    expect(depositLinkWhenNoneListed(0, 1250)?.text).toBe("See the 1,250 deposit addresses payments arrived on.");
  });
  it("shows nothing once a wallet is listed, or when no payment arrived yet", () => {
    expect(depositLinkWhenNoneListed(2, 104)).toBeNull();
    expect(depositLinkWhenNoneListed(0, 0)).toBeNull();
  });
});
