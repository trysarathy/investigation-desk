/**
 * v1/self-serve part B: the pure rules and wording of the self-serve limits and the inactivity clean-up
 * (src/lib/clearline/self-serve/limits.ts). The database enforces them (tests/control/self-serve-limits.test.ts).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIMITS, MB, contactLine, deletionDue, dueForDeletion, dueForWarning, limitMessage, longDate, megabytes, meters, statusOf,
  warningClearedText, warningText, workspaceRefusalOf,
} from "@/lib/clearline/self-serve/limits";

const DAY = 86_400_000;
const at = (iso: string) => new Date(iso);

describe("limits and their messages", () => {
  it("defaults to 50 MB of uploads, 20,000 payment rows and 5 members", () => {
    expect(DEFAULT_LIMITS).toEqual({ uploadBytes: 50 * MB, paymentRows: 20_000, members: 5 });
  });

  it("formats megabytes for people", () => {
    expect(megabytes(50 * MB)).toBe("50 MB");
    expect(megabytes(12.34 * MB)).toBe("12.3 MB");
    expect(megabytes(0)).toBe("0 MB");
    expect(megabytes(1024 * MB)).toBe("1,024 MB");
  });

  it("names how to ask Clearline: the support address when it is one, a fallback otherwise", () => {
    expect(contactLine("support@clearline.example")).toBe("support@clearline.example");
    expect(contactLine("not an address")).toMatch(/^reply to any Clearline email/);
    expect(contactLine(undefined)).toMatch(/^reply to any Clearline email/);
  });

  it("says plainly which limit was reached and how to raise it", () => {
    expect(limitMessage("uploads", 50 * MB, "x@y.example")).toBe("This workspace has reached its limit of 50 MB of uploads, so nothing was stored. Delete files you no longer need, or ask Clearline to raise it: x@y.example.");
    expect(limitMessage("payment_rows", 20_000, "x@y.example")).toBe("This workspace's limit is 20,000 payment rows and bringing these rows in would go past it, so nothing was imported. Contact us to raise it: x@y.example.");
    expect(limitMessage("payment_rows", 1_500_000, "c")).toContain("limit is 1,500,000 payment rows");
    expect(limitMessage("members", 5, "x@y.example")).toBe("This workspace has reached its limit of 5 members (people with access plus pending invitations). Ask Clearline to raise it: x@y.example.");
  });

  it("maps the database's refusals to an HTTP status and message, and nothing else", () => {
    expect(workspaceRefusalOf("workspace limit: uploads 52428800", "c")).toMatchObject({ status: 409, code: "WORKSPACE_LIMIT_REACHED", kind: "uploads", message: expect.stringContaining("50 MB") });
    expect(workspaceRefusalOf("workspace limit: payment_rows 20000", "c")).toMatchObject({ status: 409, kind: "payment_rows", message: expect.stringContaining("limit is 20,000 payment rows") });
    expect(workspaceRefusalOf("workspace limit: members 5", "c")).toMatchObject({ status: 409, kind: "members" });
    expect(workspaceRefusalOf("workspace suspended", "c")).toMatchObject({ status: 403, code: "WORKSPACE_SUSPENDED" });
    expect(workspaceRefusalOf("workspace deleted", "c")).toMatchObject({ status: 403, code: "WORKSPACE_DELETED" });
    for (const other of [undefined, "", "workspace limit: disks 5", "permission denied for table uploads", "workspace suspended because"]) expect(workspaceRefusalOf(other, "c")).toBeNull();
  });
});

describe("the inactivity rules", () => {
  const last = at("2026-10-01T10:00:00Z");
  it("warns from 30 days without a sign-in, once", () => {
    expect(dueForWarning(new Date(last.getTime() + 30 * DAY - 1), last, null)).toBe(false);
    expect(dueForWarning(new Date(last.getTime() + 30 * DAY), last, null)).toBe(true);
    expect(dueForWarning(new Date(last.getTime() + 40 * DAY), last, at("2026-10-31T10:00:00Z"))).toBe(false);
  });

  it("deletes 45 days after the last sign-in, and never sooner than 15 days after the warning", () => {
    const warned = new Date(last.getTime() + 30 * DAY);
    expect(deletionDue(last, warned)).toEqual(new Date(last.getTime() + 45 * DAY));
    expect(dueForDeletion(new Date(last.getTime() + 45 * DAY - 1), last, warned)).toBe(false);
    expect(dueForDeletion(new Date(last.getTime() + 45 * DAY), last, warned)).toBe(true);
    // the job ran late: warned on day 40 → deleted on day 55, not 45
    const late = new Date(last.getTime() + 40 * DAY);
    expect(deletionDue(last, late)).toEqual(new Date(last.getTime() + 55 * DAY));
    expect(dueForDeletion(new Date(last.getTime() + 50 * DAY), last, late)).toBe(false);
    // never without a warning
    expect(dueForDeletion(new Date(last.getTime() + 400 * DAY), last, null)).toBe(false);
  });

  it("words the warning and the cleared warning with the date", () => {
    const due = at("2026-11-15T10:00:00Z");
    expect(longDate(due)).toBe("15 November 2026");
    expect(warningText(due)).toBe("This workspace will be deleted on 15 November 2026 because nobody has signed in for 30 days. Sign in or contact us to keep it.");
    expect(warningClearedText(due)).toMatch(/^Nobody had signed in to this workspace for 30 days, so it was going to be deleted on 15 November 2026\. Your sign-in has kept it/);
  });

  it("orders the status: deleted, suspended, warned, active", () => {
    const d = new Date();
    expect(statusOf({ deletedAt: d, suspendedAt: d, inactivityWarnedAt: d })).toBe("deleted");
    expect(statusOf({ deletedAt: null, suspendedAt: d, inactivityWarnedAt: d })).toBe("suspended");
    expect(statusOf({ deletedAt: null, suspendedAt: null, inactivityWarnedAt: d })).toBe("warned");
    expect(statusOf({ deletedAt: null, suspendedAt: null, inactivityWarnedAt: null })).toBe("active");
  });
});

describe("the meters", () => {
  it("count members with pending invitations, cap the bar at 100% and say the state in words", () => {
    const m = meters({ uploadBytes: 45 * MB, paymentRows: 25_000, members: 3, pendingInvitations: 1 }, DEFAULT_LIMITS);
    expect(m.map((x) => [x.kind, x.usedText, x.limitText, x.percent, x.state])).toEqual([
      ["uploads", "45 MB", "50 MB", 90, "near"],
      ["payment_rows", "25,000", "20,000", 100, "full"],
      ["members", "4", "5", 80, "near"],
    ]);
    expect(meters({ uploadBytes: 0, paymentRows: 0, members: 1, pendingInvitations: 0 }, DEFAULT_LIMITS).map((x) => x.state)).toEqual(["ok", "ok", "ok"]);
  });
});
