import { expect, it } from "vitest";
import { WEBHOOK_EVENTS } from "@/lib/clearline/api-v1/webhooks";
import { shortEndpoint, successRate, tryOk, tryResult, WEBHOOK_EVENT_HELP } from "@/lib/clearline/api-v1/webhook-events";

it("offers only events that exist and that something sends today", () => {
  for (const e of Object.keys(WEBHOOK_EVENT_HELP)) expect(WEBHOOK_EVENTS).toContain(e);
  expect(Object.keys(WEBHOOK_EVENT_HELP)).not.toContain("sync.completed");
});
it("reads a try's result in plain words", () => {
  const r = (status: number | null, error: string | null = null) => tryResult({ status, error, ms: 84 });
  expect([r(200), r(503), r(302), r(null, "timeout"), r(null, "address_refused"), r(null, "new_code")]).toEqual(["200 · 84 ms", "503", "302", "No answer in 5 s", "Not a public address", "Not sent"]);
  expect([200, 299, 302, 503, null].map((status) => tryOk({ status }))).toEqual([true, true, false, false, false]);
});
it("never rounds a success rate up, and says nothing when nothing was sent", () => {
  expect([successRate(0, 0), successRate(1999, 2000), successRate(249, 250), successRate(5, 5), successRate(0, 3)]).toEqual([null, "99.9%", "99.6%", "100%", "0%"]);
});
it("shortens an endpoint to its first host name and last part", () => {
  expect(["https://ops.example.com/hooks/clearline", "https://ops.example.com/cl", "https://ops.example.com/", "https://ops.example.com/a-very-long-last-part"].map(shortEndpoint)).toEqual(["ops…/clearline", "ops…/cl", "ops…", "ops…/a-very-long…"]);
});
