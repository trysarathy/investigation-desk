import { describe, expect, it } from "vitest";
import { merchantNavFor } from "@/server/merchant-nav";
import { navIconFor } from "@/components/merchant/Sidebar";

// v4 shell: every page in the sidebar gets one of the approved mockup icons, by the nearest v4 screen.
describe("sidebar icons (v4 mockups)", () => {
  it("maps the v4 screens to their mockup icons", () => {
    expect(navIconFor("/control/merchant/overview")).toBe("overview");
    expect(navIconFor("/control/merchant/payments")).toBe("tx");
    expect(navIconFor("/control/merchant/exceptions")).toBe("exc");
    expect(navIconFor("/control/merchant/journal")).toBe("jrn");
    expect(navIconFor("/control/merchant/connect")).toBe("int");
    expect(navIconFor("/control/merchant/settings")).toBe("set");
    expect(navIconFor("/control/security")).toBe("lock");
  });
  it("gives every page any role can see an icon (unknown pages fall back to reconciliation)", () => {
    for (const role of ["admin", "viewer", "approver", "payment_ops", "finance", "auditor"] as const)
      for (const i of merchantNavFor({ role, entityScope: null }, "merchant")) expect(navIconFor(i.href), i.href).toMatch(/^[a-z]+$/);
    expect(navIconFor("/control/merchant/new-thing")).toBe("rec");
  });
});
