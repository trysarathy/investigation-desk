/**
 * feat/retention-cron: GET /api/control/cron/retention. Without the cron secret nothing runs (401); without the
 * retention (owner) login it refuses with 503 and reports it (log line and error tracker), never a silent 200; with
 * both it opens the owner login and runs the full retention pass (runRetention) once, then closes the login.
 * The database is mocked here; tests/control/privacy-retention.test.ts runs the real pass.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ open: [] as (string | undefined)[], run: 0, closed: 0, fail: false }));
vi.mock("@/server/merchant-setup", () => ({
  openOwnerDb: async (url: string | undefined) => { calls.open.push(url); return { db: { fake: true }, close: async () => { calls.closed++; } }; },
}));
vi.mock("@/server/privacy/retention", () => ({
  runRetention: async (db: unknown, o: { now: Date }) => {
    calls.run++;
    expect(db).toEqual({ fake: true });
    expect(o.now).toBeInstanceOf(Date);
    if (calls.fail) throw Object.assign(new Error("boom"), { code: "XX_TEST" });
    return { runId: "run-1", dryRun: false, counts: { uploads: 2, files: 2 } };
  },
}));

import { GET } from "@/app/api/control/cron/retention/route";
import { MemoryErrorTracker, setErrorTrackerForTests } from "@/server/ops/errors";

const SECRET = "fictional-cron-secret-0001";
const env = { ...process.env };
let tracker: MemoryErrorTracker;
const req = (auth?: string) => new Request("http://127.0.0.1:3100/api/control/cron/retention", { headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  Object.assign(calls, { open: [], run: 0, closed: 0, fail: false });
  tracker = new MemoryErrorTracker();
  setErrorTrackerForTests(tracker);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  process.env.CRON_SECRET = SECRET;
  process.env.DATABASE_RETENTION_URL = "postgres://fictional-owner@127.0.0.1:1/none";
});
afterEach(() => { process.env = { ...env }; setErrorTrackerForTests(undefined); vi.restoreAllMocks(); });

describe("GET /api/control/cron/retention", () => {
  it("refuses without the cron secret, with a wrong one, and when CRON_SECRET is unset; nothing runs", async () => {
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req(`Bearer ${SECRET}x`))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await GET(req(`Bearer ${SECRET}`))).status).toBe(401);
    expect(calls).toMatchObject({ open: [], run: 0 });
  });

  it("refuses loudly without DATABASE_RETENTION_URL: 503 with a plain message, logged and sent to the error tracker", async () => {
    delete process.env.DATABASE_RETENTION_URL;
    delete process.env.CLEARLINE_DB_FROM_NEON;
    const r = await GET(req(`Bearer ${SECRET}`));
    expect(r.status).toBe(503);
    const body = await r.json();
    expect(body.error.code).toBe("RETENTION_NOT_CONFIGURED");
    expect(body.error.message).toMatch(/DATABASE_RETENTION_URL .* not configured, and no hosted owner login was found\. Uploaded files are not being deleted\./);
    expect(calls.run).toBe(0);
    expect(console.error).toHaveBeenCalledWith(JSON.stringify({ event: "retention_cron_failed", code: "RETENTION_NOT_CONFIGURED" }));
    expect(tracker.events.map((e) => e.tags)).toEqual([{ event: "retention_cron_failed", code: "RETENTION_NOT_CONFIGURED" }]);
  });

  it("on a hosted Neon deployment without DATABASE_RETENTION_URL, runs on the hosted owner login", async () => {
    delete process.env.DATABASE_RETENTION_URL;
    Object.assign(process.env, { CLEARLINE_DB_FROM_NEON: "1", CLEARLINE_OWNER_PASSWORD: "fictional-owner-pw", PGHOST_UNPOOLED: "ep-fictional.example.neon.tech" });
    delete process.env.CLEARLINE_DB_NAME; delete process.env.CLEARLINE_DB_PORT; delete process.env.CLEARLINE_DB_SSLMODE;
    const r = await GET(req(`Bearer ${SECRET}`));
    expect(r.status).toBe(200);
    expect(calls).toMatchObject({ open: ["postgres://clearline_owner:fictional-owner-pw@ep-fictional.example.neon.tech/clearline?sslmode=verify-full"], run: 1, closed: 1 });
  });

  it("runs the full retention pass on the retention login and answers counts only", async () => {
    const r = await GET(req(`Bearer ${SECRET}`));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ runId: "run-1", counts: { uploads: 2, files: 2 } });
    expect(calls).toMatchObject({ open: ["postgres://fictional-owner@127.0.0.1:1/none"], run: 1, closed: 1 });
  });

  it("a failed pass is a 500, reported, and the login is still closed", async () => {
    calls.fail = true;
    const r = await GET(req(`Bearer ${SECRET}`));
    expect(r.status).toBe(500);
    expect((await r.json()).error.code).toBe("RETENTION_FAILED");
    expect(calls.closed).toBe(1);
    expect(tracker.events[0].tags).toMatchObject({ event: "retention_cron_failed", code: "XX_TEST" });
  });
});
