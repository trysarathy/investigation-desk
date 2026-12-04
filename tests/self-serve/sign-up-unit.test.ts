/**
 * v1/self-serve part A, unit level (no database): when self sign-up is on and which ways can work, the disposable-domain
 * list, the country and time-zone choices, the company slug, the 24-hour MFA grace (an injected clock), the CSP that
 * admits Turnstile on the sign-up page only, and the server-side Turnstile check (a fake siteverify; never the network).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { selfSignupEnabled, selfSignupFlag, signUpMethods, turnstileKeys, turnstileOn, SIGN_UP_PATH } from "@/lib/clearline/self-signup/config";
import { BASE_CURRENCIES, COUNTRY_CODES, countryOptions, isCountryCode, isTimeZone, timeZoneOptions } from "@/lib/clearline/self-signup/countries";
import { DISPOSABLE_LIST, isDisposableEmail } from "@/server/self-signup/disposable";
import { inMfaGrace, mfaGraceUntil, MFA_GRACE_HOURS } from "@/server/mfa-gate";
import { nonceContentSecurityPolicy } from "@/middleware";
import list from "@/server/self-signup/disposable-domains.json";
import { TURNSTILE_POLICY } from "@/lib/net/outbound-hosts";
import { TURNSTILE_VERIFY_URL } from "@/lib/clearline/self-signup/config";

const BASE = { CLEARLINE_SELF_SIGNUP: "1", DATABASE_PROVISIONING_URL: "postgres://fictional", CLEARLINE_EMAIL_SENDER: "outbox", CLEARLINE_GOOGLE_CLIENT_ID: "id", CLEARLINE_GOOGLE_CLIENT_SECRET: "secret" };

describe("config: on only with CLEARLINE_SELF_SIGNUP=1 and a way that can work", () => {
  it("off unless exactly 1", () => {
    for (const v of [undefined, "", "0", "true", "yes", " 1"]) {
      const env = { ...BASE, CLEARLINE_SELF_SIGNUP: v };
      expect(selfSignupFlag(env), String(v)).toBe(false);
      expect(selfSignupEnabled(env), String(v)).toBe(false);
      expect(signUpMethods(env)).toEqual({ google: false, emailCode: false, password: false });
    }
    expect(selfSignupEnabled(BASE)).toBe(true);
  });
  it("each way needs its own settings; none working means off", () => {
    expect(signUpMethods(BASE)).toEqual({ google: true, emailCode: true, password: true });
    expect(signUpMethods({ ...BASE, CLEARLINE_GOOGLE_CLIENT_SECRET: "" })).toEqual({ google: false, emailCode: true, password: true });
    expect(signUpMethods({ ...BASE, CLEARLINE_EMAIL_SENDER: undefined })).toEqual({ google: true, emailCode: false, password: false });
    expect(signUpMethods({ ...BASE, CLEARLINE_EMAIL_SENDER: undefined, RESEND_API_KEY: "re_fictional" })).toEqual({ google: true, emailCode: true, password: true });
    expect(selfSignupEnabled({ ...BASE, CLEARLINE_EMAIL_SENDER: undefined, CLEARLINE_GOOGLE_CLIENT_ID: undefined })).toBe(false);
    expect(selfSignupEnabled({ ...BASE, DATABASE_PROVISIONING_URL: undefined })).toBe(false);
    expect(selfSignupEnabled({ ...BASE, DATABASE_PROVISIONING_URL: undefined, CLEARLINE_DB_FROM_NEON: "1" })).toBe(true);
  });
  it("Turnstile only with both keys, and only while sign-up is on", () => {
    const keys = { CLEARLINE_TURNSTILE_SITE_KEY: "site", CLEARLINE_TURNSTILE_SECRET_KEY: "secret" };
    expect(turnstileKeys({ ...BASE, ...keys })).toEqual({ siteKey: "site", secretKey: "secret" });
    expect(turnstileOn({ ...BASE, ...keys })).toBe(true);
    expect(turnstileOn({ ...BASE, CLEARLINE_TURNSTILE_SITE_KEY: "site" })).toBe(false);
    expect(turnstileOn({ ...BASE, CLEARLINE_TURNSTILE_SECRET_KEY: "secret" })).toBe(false);
    expect(turnstileOn({ ...keys })).toBe(false);
  });
  it("the sign-up page is under the public sign-in path", () => {
    expect(SIGN_UP_PATH.startsWith("/control/sign-in/")).toBe(true);
  });
});

describe("disposable addresses", () => {
  it("the committed list records its source, licence and date, and has thousands of domains", () => {
    expect(list.source).toMatch(/^https:\/\/github\.com\/disposable-email-domains\//);
    expect(list.licence).toBe("CC0-1.0");
    expect(list.fetchedAt).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}/);
    expect(DISPOSABLE_LIST.count).toBeGreaterThan(1000);
    expect(list.domains).toEqual([...list.domains].sort());
  });
  it("refuses a listed domain and its sub-domains, in any case; never a common provider", () => {
    expect(isDisposableEmail("a@mailinator.com")).toBe(true);
    expect(isDisposableEmail("a@x.MAILINATOR.com")).toBe(true);
    expect(isDisposableEmail("a@mailinator.com.")).toBe(true);
    for (const e of ["a@gmail.com", "a@outlook.com", "a@yahoo.com", "a@icloud.com", "a@proton.me", "a@coatsrus.example", "a@company.com.sg", "nobody"]) expect(isDisposableEmail(e), e).toBe(false);
  });
});

describe("country, time zone and currency choices", () => {
  it("ISO 3166-1 alpha-2 codes with English names, sorted; IANA zones", () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(240);
    expect(isCountryCode("SG")).toBe(true);
    expect(isCountryCode("XX")).toBe(false);
    expect(isCountryCode("sg")).toBe(false);
    const opts = countryOptions();
    expect(opts.find((o) => o.value === "AE")?.label).toBe("United Arab Emirates");
    expect(opts.map((o) => o.label)).toEqual([...opts.map((o) => o.label)].sort((a, b) => a.localeCompare(b, "en-GB")));
    expect(timeZoneOptions()).toContain("Asia/Singapore");
    expect(timeZoneOptions()).toContain("UTC");
    expect(isTimeZone("Asia/Dubai")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect([...BASE_CURRENCIES]).toEqual(["SGD", "USD", "AED"]);
  });
});

describe("the MFA grace period (an injected clock)", () => {
  it("24 hours from the organisation's creation, then over", () => {
    const created = new Date("2026-12-04T00:00:00Z");
    expect(MFA_GRACE_HOURS).toBe(24);
    expect(mfaGraceUntil(created).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(inMfaGrace(created, created.getTime())).toBe(true);
    expect(inMfaGrace(created, created.getTime() + 24 * 3600_000 - 1)).toBe(true);
    expect(inMfaGrace(created, created.getTime() + 24 * 3600_000)).toBe(false);
    expect(inMfaGrace(created, created.getTime() + 30 * 24 * 3600_000)).toBe(false);
  });
});

describe("CSP: Cloudflare's frame and script on the sign-up page only, and only while Turnstile is on", () => {
  const d = (csp: string) => Object.fromEntries(csp.split("; ").map((x) => { const [k, ...v] = x.split(" "); return [k, v.join(" ")]; }));
  it("off (the default): unchanged", () => {
    expect(nonceContentSecurityPolicy("abc", false)).toBe(nonceContentSecurityPolicy("abc", false, { turnstile: false }));
    expect(d(nonceContentSecurityPolicy("abc", false))["frame-src"]).toBe("'none'");
  });
  it("on: only frame-src and script-src change", () => {
    const off = d(nonceContentSecurityPolicy("abc", false)), on = d(nonceContentSecurityPolicy("abc", false, { turnstile: true }));
    expect(on["frame-src"]).toBe("https://challenges.cloudflare.com");
    expect(on["script-src"]).toBe("'self' 'nonce-abc' 'strict-dynamic' https://challenges.cloudflare.com");
    for (const k of Object.keys(off)) if (k !== "frame-src" && k !== "script-src") expect(on[k], k).toBe(off[k]);
  });
});

describe("the server's Turnstile check (fake siteverify)", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("siteverify's host is the one host on its outbound policy", () => {
    expect(TURNSTILE_POLICY.hosts).toEqual([new URL(TURNSTILE_VERIFY_URL).host]);
  });
  it("off: passes without calling anyone; on: needs success, this host and the sign-up action; fails closed", async () => {
    const { turnstilePasses, setTurnstileDepsForTests } = await import("@/server/self-signup/turnstile");
    setTurnstileDepsForTests({ lookup: async () => [{ address: "104.16.0.1", family: 4 }] });
    const calls: string[] = [];
    let answer: unknown = { success: true, hostname: "app.example", action: "sign-up" };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe("manual"); // through the SSRF-safe client
      calls.push(`${url} ${String(init.body)}`);
      if (answer === "throw") throw new Error("network down");
      return new Response(JSON.stringify(answer), { status: 200 });
    });
    vi.stubEnv("CLEARLINE_TURNSTILE_SITE_KEY", "");
    expect(await turnstilePasses(undefined, null)).toBe(true);
    expect(calls).toEqual([]);
    vi.stubEnv("CLEARLINE_TURNSTILE_SITE_KEY", "site");
    vi.stubEnv("CLEARLINE_TURNSTILE_SECRET_KEY", "fictional-secret");
    vi.stubEnv("CLEARLINE_ORIGIN", "https://app.example");
    expect(await turnstilePasses(undefined, null)).toBe(false);
    expect(await turnstilePasses("tok", "198.51.100.1")).toBe(true);
    expect(calls.at(-1)).toContain("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(calls.at(-1)).toContain("secret=fictional-secret");
    expect(calls.at(-1)).toContain("remoteip=198.51.100.1");
    for (const a of [{ success: false }, { success: true, hostname: "evil.example", action: "sign-up" }, { success: true, hostname: "app.example", action: "login" }, "throw"]) {
      answer = a;
      expect(await turnstilePasses("tok", null), JSON.stringify(a)).toBe(false);
    }
  });
});
