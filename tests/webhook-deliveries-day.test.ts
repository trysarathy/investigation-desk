import { describe, expect, it } from "vitest";
import { deliveriesDay, deliveriesHead } from "@/lib/clearline/api-v1/webhook-events";

// B306 (mockup 07-developers, Recent deliveries): a try's time on one line; the day said once when every try shares it.
describe("Recent deliveries: the day once, the time on one line (B306)", () => {
  const t = (at: string) => ({ at });
  it("one UTC day: that day, in the card head", () => {
    const tries = [t("2026-12-19T20:11:55.000Z"), t("2026-12-19T19:27:55.000Z")];
    expect(deliveriesDay(tries)).toBe("2026-12-19");
    expect(deliveriesHead(tries)).toBe("2 tries · 19 Dec 2026, UTC");
  });
  it("tries across midnight UTC: no shared day, each row keeps its own", () => {
    const tries = [t("2026-12-20T00:03:00.000Z"), t("2026-12-19T23:58:00.000Z")];
    expect(deliveriesDay(tries)).toBeNull();
    expect(deliveriesHead(tries)).toBe("2 tries · UTC");
  });
  it("the day is UTC, not the reader's zone (23:30 UTC is still that day)", () => {
    expect(deliveriesHead([t("2026-01-05T23:30:00.000Z")])).toBe("1 try · 5 Jan 2026, UTC");
  });
  it("nothing sent: no day; waiting messages come first, as before", () => {
    expect(deliveriesDay([])).toBeNull();
    expect(deliveriesHead([], 3)).toBe("3 waiting · UTC");
  });
  it("B381: counts every try the log holds, not only those listed", () => {
    expect(deliveriesHead([t("2026-12-19T20:11:55.000Z")], 0, 1234)).toBe("1,234 tries · 19 Dec 2026, UTC");
  });
});
