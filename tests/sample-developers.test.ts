import { describe, expect, it } from "vitest";
import { sampleDevelopers } from "@/lib/clearline/sample-developers";
import { API_KEY_RE, API_SCOPES, maskedKey } from "@/lib/clearline/api-keys";
import { WEBHOOK_EVENTS } from "@/lib/clearline/api-v1/webhooks";
import { successRate, tryOk } from "@/lib/clearline/api-v1/webhook-events";
import { merchantNavFor } from "@/server/merchant-nav";

// B286 (mockup 07-developers-dark): the read-only example a Viewer of the sample company sees on Developers.
const now = Date.parse("2026-12-29T02:00:00Z");
const x = sampleDevelopers(now);

describe("sample company Developers example", () => {
  it("shows three keys, two endpoints and five deliveries, as in the mockup", () => {
    expect([x.keys.length, x.endpoints.length, x.tries.length]).toEqual([3, 2, 5]);
  });

  it("uses only real scopes and events, test-mode masks that can never be a usable key", () => {
    for (const k of x.keys) {
      for (const sc of k.scopes) expect(API_SCOPES).toContain(sc);
      expect(k.prefix).toMatch(/^cl_test_[0-9a-f]{4}$/);
      const shown = maskedKey(k.prefix, k.last4);
      expect(API_KEY_RE.test(shown)).toBe(false);
      expect(shown).toContain("•");
    }
    for (const e of x.endpoints) for (const ev of e.events) expect(WEBHOOK_EVENTS).toContain(ev as never);
    for (const t of x.tries) expect(WEBHOOK_EVENTS).toContain(t.event as never);
  });

  it("points only at the reserved .example domain", () => {
    for (const u of [...x.endpoints.map((e) => e.url), ...x.tries.map((t) => t.url)]) expect(new URL(u).hostname).toMatch(/\.example$/);
  });

  it("counts times back from now: created and used in the past, expiry ahead, deliveries newest first", () => {
    for (const k of x.keys) {
      expect(Date.parse(k.createdAt)).toBeLessThan(now);
      expect(Date.parse(k.expiresAt)).toBeGreaterThan(now);
      if (k.lastUsedAt) expect(Date.parse(k.lastUsedAt)).toBeLessThan(now);
    }
    const at = x.tries.map((t) => Date.parse(t.at));
    expect(at).toEqual([...at].sort((a, b) => b - a));
    expect(sampleDevelopers(now + 86_400_000).keys[0].createdAt).not.toBe(x.keys[0].createdAt);
  });

  it("Logs: requests to real /v1 routes made with the example keys, newest first, one refused for a missing scope", () => {
    const routes = ["transfers", "matches", "exceptions", "invoices", "wallets"].map((r) => `/api/control/v1/${r}`);
    for (const r of x.requests) {
      expect(routes).toContain(r.path);
      expect(x.keys.some((k) => r.key === `${k.prefix}…${k.last4}` && r.keyName === k.name)).toBe(true);
    }
    const at = x.requests.map((r) => Date.parse(r.at));
    expect(at).toEqual([...at].sort((a, b) => b - a));
    // a request answered 200 had its scope; the refused one did not
    for (const r of x.requests) expect(x.keys.find((k) => k.name === r.keyName)!.scopes.includes(`${r.path.split("/").at(-1)}:read`)).toBe(r.status === 200);
    expect(x.requests.filter((r) => r.status !== 200).map((r) => [r.status, r.path])).toEqual([[403, "/api/control/v1/wallets"]]);
  });

  it("success rates read as in the mockup and never round up to 100%", () => {
    expect(x.endpoints.map((e) => successRate(e.ok24h, e.tries24h))).toEqual(["99.6%", "100%"]);
    expect(x.tries.filter((t) => !tryOk(t)).map((t) => t.status)).toEqual([503]);
  });

  it("Developers is listed for a sample company's Viewer, and still not for a real company's", () => {
    const viewer = { role: "viewer" as const, entityScope: null };
    const has = (o: { sampleCompany?: boolean }) => merchantNavFor(viewer, "merchant", o).some((i) => i.href === "/control/merchant/developers");
    expect([has({ sampleCompany: true }), has({}), has({ sampleCompany: false })]).toEqual([true, false, false]);
  });
});
