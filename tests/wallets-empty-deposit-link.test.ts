import { describe, expect, it } from "vitest";
import { depositLinkWhenNoneListed, walletTab, walletsTitleCount } from "../src/lib/clearline/merchant/wallets-view";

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

// B372: with none listed, the page opens on the deposit addresses payments arrived on, and the title counts them
describe("walletTab and walletsTitleCount", () => {
  it("opens on Deposit addresses when no wallet is listed and payments arrived", () => {
    expect(walletTab(undefined, { listed: 0, deposit: 262 })).toBe("deposit");
    expect(walletsTitleCount(0, 262)).toEqual({ count: 262, noun: "deposit addresses" });
    expect(walletsTitleCount(0, 1)).toEqual({ count: 1, noun: "deposit address" });
  });
  it("keeps Your wallets once one is listed, when nothing arrived yet, and when no counts are given", () => {
    expect(walletTab(undefined, { listed: 2, deposit: 262 })).toBe("listed");
    expect(walletTab(undefined, { listed: 0, deposit: 0 })).toBe("listed");
    expect(walletTab(undefined)).toBe("listed");
    expect(walletsTitleCount(2, 262)).toEqual({ count: 2, noun: "wallets listed" });
    expect(walletsTitleCount(0, 0)).toEqual({ count: 0, noun: "wallets listed" });
  });
  it("a tab asked for always wins, and an unknown one falls back to the default", () => {
    expect(walletTab("listed", { listed: 0, deposit: 262 })).toBe("listed");
    expect(walletTab("counterparty", { listed: 0, deposit: 262 })).toBe("counterparty");
    expect(walletTab("nonsense", { listed: 0, deposit: 262 })).toBe("deposit");
  });
});
