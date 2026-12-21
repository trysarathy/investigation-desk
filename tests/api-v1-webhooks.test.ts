import { describe, expect, it } from "vitest";
import { verifyWebhook } from "@/lib/clearline/provider-api/webhook";
import { checkEndpoint, delivered, nextAttemptAt, RETRY_AFTER_SECONDS, signedDelivery, webhookBody } from "@/lib/clearline/api-v1/webhooks";

// v4 M5 part 4. Fictional values.
const SECRET = "whsec_fictional_test_only_0123456789abcdef", T = 1_798_000_000;
const body = webhookBody({ id: "evt_1", type: "payment.matched", at: new Date(T * 1000), recordId: "BK-1", entityId: "ENT-1", status: "matched" });

describe("the signature", () => {
  const { raw, signature } = signedDelivery(body, SECRET, T);
  const check = (o: Partial<Parameters<typeof verifyWebhook>[0]> = {}) => verifyWebhook({ secret: SECRET, body: new TextEncoder().encode(raw), signature, nowSeconds: T + 5, ...o });
  it("is accepted by the same rule Clearline checks incoming webhooks with", () => expect(check()).toMatchObject({ ok: true, eventId: "evt_1" }));
  it("fails for a changed body, another secret, or a replay after five minutes", () => {
    expect(check({ body: new TextEncoder().encode(raw.replace("BK-1", "BK-2")) })).toEqual({ ok: false, reason: "bad_signature" });
    expect(check({ secret: `${SECRET}x` })).toEqual({ ok: false, reason: "bad_signature" });
    expect(check({ nowSeconds: T + 301 })).toEqual({ ok: false, reason: "stale_timestamp" });
  });
  it("refuses to sign with a short secret", () => expect(() => signedDelivery(body, "short", T)).toThrow());
});

it("the body carries ids and a status only", () => {
  expect(body).toEqual({ id: "evt_1", type: "payment.matched", created_at: new Date(T * 1000).toISOString(), data: { id: "BK-1", entity_id: "ENT-1", status: "matched", url: "/api/control/v1/matches" } });
});

it("retries with growing waits, stops, and ends inside 24 hours", () => {
  const at = new Date(0);
  expect(nextAttemptAt(1, at)).toEqual(new Date(60_000));
  expect(nextAttemptAt(RETRY_AFTER_SECONDS.length, at)).not.toBeNull();
  expect(nextAttemptAt(RETRY_AFTER_SECONDS.length + 1, at)).toBeNull();
  expect([...RETRY_AFTER_SECONDS]).toEqual([...RETRY_AFTER_SECONDS].sort((a, b) => a - b));
  expect(RETRY_AFTER_SECONDS.reduce((a, b) => a + b, 0)).toBeLessThan(86_400);
  expect(() => nextAttemptAt(0, at)).toThrow(RangeError);
});

it("only a 2xx answer is a delivery", () => {
  expect([200, 204, 301, 404, 503, null].map(delivered)).toEqual([true, true, false, false, false, false]);
});

describe("a customer's endpoint", () => {
  const reason = (u: string) => { const r = checkEndpoint(u); return r.ok ? "ok" : r.reason; };
  it("accepts a public https address and drops the fragment", () => expect(checkEndpoint(" https://ops.example.com/hooks?x=1#y ")).toEqual({ ok: true, url: "https://ops.example.com/hooks?x=1" }));
  it("refuses anything that could reach inside a network", () => {
    for (const h of ["localhost", "db", "api.internal", "x.local", "127.0.0.1", "2130706433", "0x7f.1", "10.0.0.8", "169.254.169.254", "[::1]", "[fd00::1]", "[::ffff:10.0.0.1]", "localhost."]) expect(reason(`https://${h}/x`), h).toBe("private_host");
  });
  it("refuses http, credentials, other ports and nonsense", () => {
    expect(["http://ops.example.com", "https://u:p@ops.example.com", "https://ops.example.com:8443/", "ops.example.com", `https://ops.example.com/${"a".repeat(500)}`].map(reason)).toEqual(["not_https", "credentials", "port", "not_a_url", "too_long"]);
  });
});
