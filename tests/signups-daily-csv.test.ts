import { describe, expect, it } from "vitest";
import { signupsDailyCsvBody } from "../src/lib/clearline/self-serve/daily-csv";

describe("platform console > Sign-ups > Last 30 days CSV (B169)", () => {
  it("has the table's columns and rows in its order, counts only", () => {
    const body = signupsDailyCsvBody([{ day: "2026-12-24", signups: 3, active: 7 }, { day: "2026-12-23", signups: 0, active: 2 }]);
    expect(body).toBe("day_utc,signups,active_workspaces\r\n2026-12-24,3,7\r\n2026-12-23,0,2\r\n");
  });
  it("is just the header with no days", () => {
    expect(signupsDailyCsvBody([])).toBe("day_utc,signups,active_workspaces\r\n");
  });
});
