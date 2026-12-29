/** B288 (mockup 02-transactions-dark): the Transactions list is newest first by its Time column. */
import { describe, expect, it } from "vitest";
import { newestFirst } from "../src/lib/clearline/merchant/tx-time";

type R = { id: string; at: string | null };
const ids = (xs: R[]) => newestFirst(xs, (x) => x.at, (x) => x.id).map((x) => x.id);

describe("newestFirst", () => {
  it("puts the latest time first, as the mockup lists 1 Dec 10:14 before 30 Nov", () => {
    expect(ids([{ id: "INV-1", at: "2026-11-30T15:58:40Z" }, { id: "INV-2", at: "2026-12-01T02:14:22Z" }, { id: "INV-3", at: "2026-12-01T01:58:03Z" }])).toEqual(["INV-2", "INV-3", "INV-1"]);
  });
  it("puts a payment with no final transfer (no time, or one that does not parse) last", () => {
    expect(ids([{ id: "INV-9", at: null }, { id: "INV-1", at: "2026-10-22T08:20:15Z" }, { id: "INV-8", at: "not a time" }])).toEqual(["INV-1", "INV-9", "INV-8"]);
  });
  it("orders equal times by the higher invoice number first, the same every time", () => {
    const xs = [{ id: "INV-2001", at: "2026-10-22T08:20:15Z" }, { id: "INV-2003", at: "2026-10-22T08:20:15Z" }, { id: "INV-2002", at: "2026-10-22T08:20:15.000Z" }];
    expect(ids(xs)).toEqual(["INV-2003", "INV-2002", "INV-2001"]);
    expect(ids([...xs].reverse())).toEqual(["INV-2003", "INV-2002", "INV-2001"]);
  });
  it("does not change the list it was given", () => {
    const xs = [{ id: "A", at: "2026-01-01T00:00:00Z" }, { id: "B", at: "2026-02-01T00:00:00Z" }];
    newestFirst(xs, (x) => x.at, (x) => x.id);
    expect(xs.map((x) => x.id)).toEqual(["A", "B"]);
  });
});
