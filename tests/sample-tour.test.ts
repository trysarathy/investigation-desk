import { describe, expect, it } from "vitest";
import { POISONING_TYPE, sampleTour } from "@/lib/clearline/merchant/sample-tour";

describe("B273 sample company guided tour", () => {
  it("has six stops in order, each a /control/merchant page", () => {
    const t = sampleTour({});
    expect(t.map((s) => s.key)).toEqual(["matched", "exceptions", "poisoning", "workbench", "report", "wallet"]);
    for (const s of t) { expect(s.href.startsWith("/control/merchant/")).toBe(true); expect(s.title && s.what && s.cta).toBeTruthy(); }
    expect(new Set(t.map((s) => s.key)).size).toBe(t.length);
  });
  it("never names a record id, only filters, so it survives a rebuilt sample company", () => {
    for (const s of sampleTour({ entityId: "ent-1", month: "2026-12" })) expect(s.href).not.toMatch(/\/(payments|exceptions|batches)\/[^?]/);
  });
  it("keeps the Overview's entity and month", () => {
    const t = Object.fromEntries(sampleTour({ entityId: "ent 1&x", month: "2026-11" }).map((s) => [s.key, s.href]));
    expect(t.matched).toBe("/control/merchant/payments?entity=ent+1%26x&result=matched");
    expect(t.report).toBe("/control/merchant/month-end?entity=ent+1%26x&month=2026-11");
    expect(t.poisoning).toBe(`/control/merchant/exceptions?status=all&type=${encodeURIComponent(POISONING_TYPE)}`);
  });
  it("leaves out what it does not know", () => {
    const t = Object.fromEntries(sampleTour({}).map((s) => [s.key, s.href]));
    expect(t.matched).toBe("/control/merchant/payments?result=matched");
    expect(t.report).toBe("/control/merchant/month-end");
    expect(t.exceptions).toBe("/control/merchant/exceptions");
  });
  it("plain words: no hype, no exclamation marks", () => {
    for (const s of sampleTour({})) expect(`${s.title} ${s.what} ${s.cta}`).not.toMatch(/!|amazing|magic|AI\b/i);
  });
});
