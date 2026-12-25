import { describe, expect, it } from "vitest";
import { apiLogPath, apiLogResult } from "../src/lib/clearline/api-keys";

describe("API request log words (B121)", () => {
  it("keeps only the /v1 path, never a query or another route", () => {
    expect(apiLogPath("/api/control/v1/transfers")).toBe("/v1/transfers");
    expect(apiLogPath("/api/control/v1/matches/")).toBe("/v1/matches");
    expect(apiLogPath("/api/control/v1/openapi.json")).toBeNull();
    expect(apiLogPath("/api/control/merchant/api-keys")).toBeNull();
  });
  it("keeps one exception by its id as the route's pattern, never the id (B179)", () => {
    expect(apiLogPath("/api/control/v1/exceptions/unidentified%3Atron%3Aabc%3A0")).toBe("/v1/exceptions/{id}");
    expect(apiLogPath("/api/control/v1/exceptions/EX-1/")).toBe("/v1/exceptions/{id}");
    expect(apiLogPath("/api/control/v1/exceptions/a/b")).toBeNull();
    expect(apiLogPath("/api/control/v1/matches/INV-1")).toBe("/v1/matches/{id}"); // B180
    expect(apiLogPath("/api/control/v1/invoices/INV-1")).toBe("/v1/invoices/{id}"); // B181
    expect(apiLogPath("/api/control/v1/wallets/W-1")).toBe("/v1/wallets/{id}"); // B182
    expect(apiLogPath("/api/control/v1/transfers/base%3A0xab%3A3")).toBe("/v1/transfers/{id}"); // B184
    expect(apiLogPath("/api/control/v1/transfers/a/b")).toBeNull();
    expect(apiLogResult(404)).toEqual({ label: "Not found", ok: false });
  });
  it("says each status in plain words", () => {
    expect(apiLogResult(200)).toEqual({ label: "OK", ok: true });
    expect(apiLogResult(403)).toEqual({ label: "Scope missing", ok: false });
    expect(apiLogResult(429).label).toBe("Rate limited");
    expect(apiLogResult(503)).toEqual({ label: "Server error", ok: false });
    expect(apiLogResult(418)).toEqual({ label: "Refused", ok: false });
  });
});
