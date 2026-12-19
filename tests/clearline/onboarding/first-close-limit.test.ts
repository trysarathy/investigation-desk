import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

// An in-memory stand-in for the database-backed counters, with the real rules (LIMITS) from src/server/rate-limit.ts.
const counted = new Map<string, number>();
vi.mock("@/server/rate-limit", async () => {
  const { LIMITS } = await vi.importActual<typeof import("@/server/rate-limit")>("@/server/rate-limit");
  const k = (scope: string, key: string) => `${scope}:${key}`;
  return {
    LIMITS,
    underLimit: async (scope: keyof typeof LIMITS, key: string | null) => !key || (counted.get(k(scope, key)) ?? 0) < LIMITS[scope].max,
    count: async (scope: string, key: string | null) => { if (key) counted.set(k(scope, key), (counted.get(k(scope, key)) ?? 0) + 1); },
  };
});
import { LIMITS } from "@/server/rate-limit";
import { firstCloseRunLimiter } from "@/server/first-close-limit";

describe("firstCloseRunLimiter (First close Run on my data, B33)", () => {
  beforeEach(() => counted.clear());

  it("lets 10 runs an hour per account, then refuses; another account is not affected", async () => {
    expect(LIMITS.first_close_own_account).toEqual({ max: 10, windowSeconds: 3600 });
    const run = firstCloseRunLimiter("user-a", null);
    for (let i = 0; i < 10; i++) expect(await run()).toBe(true);
    expect(await run()).toBe(false);
    expect(await firstCloseRunLimiter("user-b", null)()).toBe(true);
  });

  it("limits one network to 30 runs an hour across accounts, and never pools an unknown address", async () => {
    expect(LIMITS.first_close_own_ip).toEqual({ max: 30, windowSeconds: 3600 });
    for (let i = 0; i < 30; i++) expect(await firstCloseRunLimiter(`user-${i % 5}-${Math.floor(i / 5)}`, "203.0.113.0/24")()).toBe(true);
    expect(await firstCloseRunLimiter("someone-new", "203.0.113.0/24")()).toBe(false);
    expect(await firstCloseRunLimiter("someone-new", null)()).toBe(true);
  });

  it("does not count a refused run", async () => {
    const run = firstCloseRunLimiter("user-c", "198.51.100.0/24");
    for (let i = 0; i < 11; i++) await run();
    expect(counted.get("first_close_own_account:user-c")).toBe(10);
    expect(counted.get("first_close_own_ip:198.51.100.0/24")).toBe(10);
  });
});
