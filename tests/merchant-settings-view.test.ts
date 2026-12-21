import { describe, expect, it } from "vitest";
import { can } from "@/server/authz";
import { auditActor, dutyRows, gmtOffset, settingsTab, settingsTabsFor } from "@/server/settings-view";

// v4 M3b Settings
describe("settings tabs", () => {
  it("offers the audit log to an Admin only, and an unknown or refused tab opens Organisation", () => {
    expect(settingsTabsFor("admin")).toContain("audit");
    for (const r of ["finance", "payment_ops", "approver", "viewer"] as const) {
      expect(settingsTabsFor(r)).not.toContain("audit");
      expect(settingsTab("audit", r)).toBe("org");
    }
    expect(settingsTab("rules", "viewer")).toBe("rules");
    expect(settingsTab("nope", "admin")).toBe("org");
    expect(settingsTab(undefined, "admin")).toBe("org");
  });
});

describe("what each role may do", () => {
  const allowed = (duty: RegExp) => dutyRows().find((d) => duty.test(d.duty))!.roles.filter((r) => r.allowed).map((r) => r.role);
  it("is the server's own permission matrix", () => {
    expect(allowed(/^Change matching rules/)).toEqual(["admin"]);
    expect(allowed(/^Approve or reject/)).toEqual(["approver"]);
    expect(allowed(/^Export evidence/)).toEqual(["admin", "finance", "approver"]);
    expect(dutyRows()[0].roles.every((r) => r.allowed === can(r.role, "read"))).toBe(true);
  });
  it("never lets one role both propose and approve, and keeps the Auditor to its granted period", () => {
    expect(allowed(/^Approve or reject/).filter((r) => allowed(/^Propose a write-off/).includes(r))).toEqual([]);
    expect(dutyRows().filter((d) => d.roles.find((r) => r.role === "auditor")!.allowed).map((d) => d.duty)).toEqual(["Download evidence for a granted period only"]);
  });
});

it("writes the entity's fixed offset, half hours included", () => {
  expect([480, 330, 0, -300, -210].map(gmtOffset)).toEqual(["GMT+8", "GMT+5:30", "GMT", "GMT-5", "GMT-3:30"]);
});

it("names who acted, and never invents a name", () => {
  const names = new Map([["u1", "Mei Tan"]]);
  expect(auditActor({ actorUserId: "u1", source: "ui" }, names)).toBe("Mei Tan");
  expect(auditActor({ actorUserId: "u9", source: "ui" }, names)).toBe("Not a member (u9)");
  expect(auditActor({ actorUserId: null, source: "worker" }, names)).toBe("Clearline (worker)");
});
