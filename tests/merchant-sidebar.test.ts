import { describe, expect, it } from "vitest";
import { merchantNavFor, sidebarSections } from "@/server/merchant-nav";

// v4 sidebar (approved design 21 Dec 2026): WORKSPACE, ACCOUNTING, SETUP; every page the role may see appears exactly once.
const sec = (role: Parameters<typeof merchantNavFor>[0]["role"]) => sidebarSections(merchantNavFor({ role, entityScope: null }, "merchant"), "merchant");

describe("sidebar sections (v4)", () => {
  it("an Admin sees the mockups' sidebar (B359): WORKSPACE, ACCOUNTING and SETUP, and every other page under More", () => {
    const s = sec("admin");
    expect(s.map((x) => x.title)).toEqual(["Workspace", "Accounting", "Setup", "More"]);
    expect(s[0].items.map((i) => i.label)).toEqual(["Overview", "Transactions", "Invoices", "Reconciliation", "Exceptions"]);
    expect(s[1].items.map((i) => i.label)).toEqual(["Journal", "Reports", "Integrations"]);
    expect(s[2].items.map((i) => i.label)).toEqual(["Wallets", "Developers", "Settings"]);
    expect(s[3].more).toBe(true);
    expect(s[3].items.map((i) => i.label)).toEqual(["Close", "Batches", "Approvals", "Runs", "Daily report", "Posting rules", "Evidence", "Accounting export", "Pilot metrics", "Ledger connection", "Uploads & mapping", "Roles & access", "Access review", "Security", "Notifications", "Get started"]);
    expect(s[0].items[1].href).toBe("/control/merchant/payments");
    expect(s[1].items[0].href).toBe("/control/merchant/journal");
    expect(s[1].items[2].href).toBe("/control/merchant/connect");
    expect(s.slice(0, 3).every((x) => !x.more)).toBe(true);
  });

  it("a Viewer sees the mockups' pages it may open, and the rest of its own under More", () => {
    const s = sec("viewer");
    expect(s.filter((x) => !x.more).flatMap((x) => x.items.map((i) => i.label))).toEqual(["Overview", "Transactions", "Invoices", "Reconciliation", "Exceptions", "Journal", "Reports", "Integrations", "Wallets", "Settings"]);
    expect(s.at(-1)!.more).toBe(true);
  });

  it("keeps every nav page exactly once and adds only Security", () => {
    for (const role of ["admin", "viewer", "approver", "payment_ops", "finance"] as const) {
      const nav = merchantNavFor({ role, entityScope: null }, "merchant");
      const hrefs = sidebarSections(nav, "merchant").flatMap((x) => x.items.map((i) => i.href));
      expect(new Set(hrefs).size).toBe(hrefs.length);
      expect(new Set(hrefs)).toEqual(new Set([...nav.map((i) => i.href), "/control/security"]));
    }
  });

  it("a Viewer still gets no Evidence and no Roles & access", () => {
    const labels = sec("viewer").flatMap((x) => x.items.map((i) => i.label));
    expect(labels).not.toContain("Evidence");
    expect(labels).not.toContain("Roles & access");
    expect(labels).not.toContain("Developers");
  });

  it("an Auditor still sees only its own page (plus Security)", () => {
    expect(sec("auditor").flatMap((x) => x.items.map((i) => i.label))).toEqual(["Audit", "Security"]);
  });

  it("a page no section names is kept, last in Setup", () => {
    const s = sidebarSections([{ href: "/control/merchant/new-thing", label: "New thing" }], "merchant");
    expect(s.at(-1)!.items.at(-1)!.label).toBe("New thing");
  });
});
