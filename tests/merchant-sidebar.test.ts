import { describe, expect, it } from "vitest";
import { merchantNavFor, sidebarSections } from "@/server/merchant-nav";

// Master prompt v3 §9 sidebar: primary group, CONNECT, ADMIN; every page the role may see appears exactly once.
const sec = (role: Parameters<typeof merchantNavFor>[0]["role"]) => sidebarSections(merchantNavFor({ role, entityScope: null }, "merchant"), "merchant");

describe("sidebar sections (§9)", () => {
  it("an Admin sees Close · Payments · Exceptions · Batches · Evidence, then CONNECT and ADMIN", () => {
    const s = sec("admin");
    expect(s.map((x) => x.title)).toEqual([null, "Connect", "Admin"]);
    expect(s[0].items.map((i) => i.label)).toEqual(["Close", "Payments", "Exceptions", "Batches", "Evidence"]);
    expect(s[1].items.map((i) => i.label)).toEqual(["Uploads & mapping", "Accounting export", "Posting rules", "Ledger", "Connect"]);
    expect(s[2].items.map((i) => i.label).slice(0, 3)).toEqual(["Roles & access", "Access review", "Security"]);
    for (const l of ["Settings", "Pilot metrics", "Approvals", "Runs", "Notifications", "Daily report", "Overview", "Get started"]) expect(s[2].items.map((i) => i.label)).toContain(l);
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
  });

  it("an Auditor still sees only its own page (plus Security)", () => {
    expect(sec("auditor").flatMap((x) => x.items.map((i) => i.label))).toEqual(["Audit", "Security"]);
  });

  it("a page no section names is kept, last in Admin", () => {
    const s = sidebarSections([{ href: "/control/merchant/new-thing", label: "New thing" }], "merchant");
    expect(s.at(-1)!.items.at(-1)!.label).toBe("New thing");
  });
});
