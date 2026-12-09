/** Platform plan C2: the Xero organisation's timezone and the posting date (POSTING_RULES.md §11.1 P3). */
import { describe, expect, it } from "vitest";
import { ianaOfXero, postingDate, XERO_TIMEZONES } from "@/lib/accounting/connect/timezone";

describe("the ledger organisation's timezone", () => {
  it("maps Xero's timezone ids to IANA names; anything else is unknown, never guessed", () => {
    expect(ianaOfXero("SINGAPORESTANDARDTIME")).toBe("Asia/Singapore");
    expect(ianaOfXero(" gmtstandardtime ")).toBe("Europe/London");
    for (const x of ["MARSSTANDARDTIME", "", null, undefined, 8]) expect(ianaOfXero(x)).toBeNull();
    for (const z of Object.values(XERO_TIMEZONES)) expect(() => postingDate("2026-01-01T00:00:00Z", z)).not.toThrow();
  });

  it("P3's example: block time 2026-11-30 17:30 UTC posts 2026-12-01 in Singapore and 2026-11-30 in London", () => {
    expect(postingDate("2026-11-30T17:30:00Z", "Asia/Singapore")).toBe("2026-12-01");
    expect(postingDate("2026-11-30T17:30:00Z", "Europe/London")).toBe("2026-11-30");
    expect(postingDate(new Date("2026-06-30T23:30:00Z"), "Europe/London")).toBe("2026-07-01"); // British Summer Time
  });

  it("refuses a bad instant or timezone instead of guessing", () => {
    expect(() => postingDate("not a date", "Asia/Singapore")).toThrow();
    expect(() => postingDate("2026-11-30T17:30:00Z", "Mars/Olympus")).toThrow();
  });
});
