import { describe, expect, it } from "vitest";
import { apiLogPath, apiLogResult } from "../src/lib/clearline/api-keys";

describe("API request log words (B121)", () => {
  it("keeps only the /v1 path, never a query or another route", () => {
    expect(apiLogPath("/api/control/v1/transfers")).toBe("/v1/transfers");
    expect(apiLogPath("/api/control/v1/matches/")).toBe("/v1/matches");
    expect(apiLogPath("/api/control/v1/openapi.json")).toBeNull();
    expect(apiLogPath("/api/control/merchant/api-keys")).toBeNull();
  });
  it("says each status in plain words", () => {
    expect(apiLogResult(200)).toEqual({ label: "OK", ok: true });
    expect(apiLogResult(403)).toEqual({ label: "Scope missing", ok: false });
    expect(apiLogResult(429).label).toBe("Rate limited");
    expect(apiLogResult(503)).toEqual({ label: "Server error", ok: false });
    expect(apiLogResult(418)).toEqual({ label: "Refused", ok: false });
  });
});
