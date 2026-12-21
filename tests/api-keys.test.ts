import { describe, expect, it } from "vitest";
import { apiKeyMode, apiKeyStatus, maskedKey } from "@/lib/clearline/api-keys";

describe("API keys (v4 M5), pure rules", () => {
  const now = Date.parse("2026-12-21T06:00:00Z");
  const k = { expiresAt: "2027-01-01T00:00:00Z", revokedAt: null, replacedBy: null };
  it("status: revoked wins, then expired, then a replaced key is stopping", () => {
    expect(apiKeyStatus(k, now)).toBe("active");
    expect(apiKeyStatus({ ...k, replacedBy: "x" }, now)).toBe("stopping");
    expect(apiKeyStatus({ ...k, replacedBy: "x", expiresAt: "2026-12-21T06:00:00Z" }, now)).toBe("expired");
    expect(apiKeyStatus({ ...k, expiresAt: "2026-01-01T00:00:00Z", revokedAt: "2026-01-01T00:00:00Z" }, now)).toBe("revoked");
  });
  it("only live data gets live keys; the middle of a key is never shown", () => {
    expect(["live", "sample", "demo", "sample_company"].map(apiKeyMode)).toEqual(["live", "test", "test", "test"]);
    expect(maskedKey("cl_live_4f2a", "9c1e")).toBe("cl_live_4f2a••••••••••••9c1e");
  });
});
