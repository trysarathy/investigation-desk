import { describe, expect, it } from "vitest";
import { merchantNavFor, PRIMARY_NAV_ORDER } from "@/server/merchant-nav";

// Master prompt v3 §9: the left nav reads Close · Payments · Exceptions · Batches · Evidence · Connect · Admin;
// every other page stays reachable, grouped after them in its previous order.
const all = { role: "admin" as const, entityScope: null };

describe("merchant nav in the §9 order", () => {
  it("starts with the seven §9 items, in order, for an Admin", () => {
    const nav = merchantNavFor(all, "merchant");
    expect(nav.slice(0, 7).map((i) => i.label)).toEqual(["Close", "Payments", "Exceptions", "Batches", "Evidence", "Connect", "Admin"]);
    expect(nav.slice(0, 7).every((i) => i.primary === true)).toBe(true);
    expect(nav.slice(7).every((i) => !i.primary)).toBe(true);
  });

  it("keeps every other page, after the primary group, in its previous order", () => {
    const labels = merchantNavFor(all, "merchant").slice(7).map((i) => i.label);
    for (const l of ["Get started", "Overview", "Daily report", "Uploads", "Runs", "Approvals", "Accounting export", "Ledger", "Posting rules", "Pilot metrics", "Settings"]) expect(labels).toContain(l);
    expect(labels.indexOf("Get started")).toBeLessThan(labels.indexOf("Uploads"));
    expect(labels.indexOf("Uploads")).toBeLessThan(labels.indexOf("Settings"));
  });

  it("lists no page twice and links Close to the month-end cockpit", () => {
    const nav = merchantNavFor(all, "merchant");
    expect(new Set(nav.map((i) => i.href)).size).toBe(nav.length);
    expect(nav[0].href).toBe("/control/merchant/month-end");
    expect(PRIMARY_NAV_ORDER[0]).toBe("/control/merchant/month-end");
  });

  it("still hides what a role may not see: a Viewer gets no Evidence and no Admin", () => {
    const nav = merchantNavFor({ role: "viewer", entityScope: null }, "merchant");
    expect(nav.some((i) => i.label === "Evidence")).toBe(false);
    expect(nav.some((i) => i.label === "Admin")).toBe(false);
    expect(nav.filter((i) => i.primary).map((i) => i.label)).toEqual(["Close", "Payments", "Exceptions", "Batches", "Connect"]);
  });

  it("an Auditor still sees only its own page", () => {
    expect(merchantNavFor({ role: "auditor", entityScope: null }, "merchant").map((i) => i.label)).toEqual(["Audit"]);
  });
});
