// feat/ops-alerts: the daily digest's wording and the "database" error tracker's selection (no database needed).
import { describe, expect, it } from "vitest";
import { digestEmail, digestProblems, digestRecipients, type OpsCounts } from "@/server/ops/digest";
import { DatabaseErrorTracker, errorTracker } from "@/server/ops/errors";

const NOW = new Date("2026-12-08T00:13:00Z");
const clear = (over: Partial<OpsCounts> = {}): OpsCounts => ({
  since: "2026-12-07T00:13:00Z", errors: 0, errors_by_kind: [], chain_jobs_failed: 0, chain_jobs_queued: 0, chain_jobs_running: 0,
  chain_jobs_oldest_queued_seconds: 0, xero_drafts_failed: 0, cron: { chain_checks: { at: "2026-12-08T00:12:00Z", ok: true, processed: 0, failed: 0 } }, cron_failures: 0, ...over,
});

describe("the daily digest", () => {
  it("says all clear when nothing failed and the chain-check cron ran recently", () => {
    expect(digestProblems(clear(), NOW)).toEqual([]);
    expect(digestEmail(clear(), NOW).subject).toBe("Clearline daily: all clear");
    expect(digestEmail(clear(), NOW).text).toContain("Nothing failed.");
  });

  it("lists each problem in the subject, with plural words", () => {
    const c = clear({ errors: 1, chain_jobs_failed: 2, xero_drafts_failed: 1, cron_failures: 3, chain_jobs_oldest_queued_seconds: 3600 });
    expect(digestEmail(c, NOW).subject).toBe("Clearline daily: 1 server error, 2 failed chain checks, 1 failed Xero posting, 3 failed cron passes, chain checks waiting over 30 minutes");
  });

  it("flags a chain-check cron that stopped or never ran", () => {
    expect(digestProblems(clear({ cron: { chain_checks: { at: "2026-12-07T20:00:00Z", ok: true, processed: 0, failed: 0 } } }), NOW)).toEqual(["the chain-check cron has stopped"]);
    expect(digestProblems(clear({ cron: {} }), NOW)).toEqual(["no chain-check cron run recorded"]);
  });

  it("lists error kinds with their counts and links the health page on the given origin", () => {
    const t = digestEmail(clear({ errors: 3, errors_by_kind: [{ event: "request_error", type: "TypeError", code: null, count: 3, last_at: "2026-12-07T10:00:00Z" }] }), NOW, "https://app.example").text;
    expect(t).toContain("3 x request_error TypeError, last 2026-12-07 10:00 UTC");
    expect(t).toContain("Details: https://app.example/control/platform/health");
  });

  it("reads CLEARLINE_ALERT_EMAIL_TO as a list and refuses an invalid address", () => {
    expect(digestRecipients({ CLEARLINE_ALERT_EMAIL_TO: " a@x.example, b@y.example " })).toEqual(["a@x.example", "b@y.example"]);
    expect(digestRecipients({})).toEqual([]);
    expect(() => digestRecipients({ CLEARLINE_ALERT_EMAIL_TO: "a@x.example, nope" })).toThrow(/comma-separated/);
  });
});

describe("CLEARLINE_ERROR_TRACKER=database", () => {
  it("selects the database tracker, which passes only the event, type, code and release", async () => {
    expect(errorTracker({ CLEARLINE_ERROR_TRACKER: "database" })).toBeInstanceOf(DatabaseErrorTracker);
    const calls: unknown[][] = [];
    const t = new DatabaseErrorTracker({ CLEARLINE_RELEASE: "r1" }, async (...a) => { calls.push(a); });
    await t.captureException(Object.assign(new Error("secret value alice@example.com"), { code: "23505" }), { event: "api_unexpected_error" });
    await t.captureException(new TypeError("x"), { event: "Not A Name" });
    expect(calls).toEqual([["api_unexpected_error", "Error", "23505", "r1"], ["unknown", "TypeError", null, "r1"]]);
  });
});
