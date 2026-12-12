/**
 * UX 1: the merchant menu's pages grouped into at most six sections. No page may drop out of the menu or appear twice,
 * for any role; the command palette keeps the flat list (merchantNavFor is unchanged).
 */
import { describe, expect, it } from "vitest";
import { merchantNavFor, merchantNavGroups } from "../src/server/merchant-nav";

const ROLES = ["finance", "approver", "viewer", "admin", "auditor"] as const;
const ctx = (role: (typeof ROLES)[number]) => ({ role, entityScope: null }) as Parameters<typeof merchantNavFor>[0];

describe("merchant menu sections", () => {
  for (const role of ROLES) {
    it(`${role}: every page is in exactly one section, at most six sections, none empty`, () => {
      const flat = merchantNavFor(ctx(role), "merchant", { sampleCompany: true });
      const groups = merchantNavGroups(flat, "merchant");
      expect(groups.length).toBeLessThanOrEqual(6);
      expect(groups.every((g) => g.items.length > 0)).toBe(true);
      expect(groups.flatMap((g) => g.items.map((i) => i.href)).sort()).toEqual(flat.map((i) => i.href).sort());
    });
  }

  it("Finance sees Inbox, Payments, Close, Uploads, Reports, Settings, in that order, with the inbox first in its section", () => {
    const groups = merchantNavGroups(merchantNavFor(ctx("finance"), "merchant"), "merchant");
    expect(groups.map((g) => g.label)).toEqual(["Inbox", "Payments", "Close", "Uploads", "Reports", "Settings"]);
    expect(groups[0].items[0]).toEqual({ href: "/control/merchant/exceptions", label: "Exceptions" });
    expect(groups.find((g) => g.label === "Close")!.items.map((i) => i.label)).toEqual(["Month-end", "Ledger", "Accounting export", "Posting rules"]);
  });

  it("a page the sections do not list still appears (under Settings), and small menus stay flat", () => {
    const extra = [...merchantNavFor(ctx("admin"), "merchant"), { href: "/control/merchant/new-page", label: "New page" }];
    expect(merchantNavGroups(extra, "merchant").at(-1)!.items.map((i) => i.label)).toContain("New page");
    expect(merchantNavGroups(merchantNavFor(ctx("auditor"), "merchant"), "merchant")).toEqual([{ label: "Audit", items: [{ href: "/control/merchant/audit", label: "Audit" }] }]);
    const provider = merchantNavFor(ctx("admin"), "provider");
    expect(merchantNavGroups(provider, "provider").map((g) => g.items.length)).toEqual(provider.map(() => 1));
  });
});
