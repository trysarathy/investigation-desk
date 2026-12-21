/**
 * v1/email-access Part A, without a database or network: the Resend sender (with an injected fetch; Resend is never
 * reached), which sender is selected, the invitation e-mail wording, the sign-in page with the methods on and off,
 * and the small helpers. All addresses, keys and ids are fictional, test-only values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { idempotencyKey, RESEND_ENDPOINT, ResendRefused, resendFromEnv, resendSender, DEFAULT_EMAIL_FROM } from "../../src/server/email/resend";
import { emailSender, invitationSender } from "../../src/server/email";
import { outboxSender } from "../../src/server/email/outbox";
import { invitationEmail } from "../../src/server/onboarding/invitations";
import { invitationSignInLines, isPasswordlessPath, neverSignsIn, normaliseEmail, signInCodeEmail } from "../../src/server/passwordless";
import { signInMethods } from "../../src/server/auth-methods";

const FAKE_KEY = "re_fictional_test_only_key_0001";
const KEYS = ["RESEND_API_KEY", "CLEARLINE_EMAIL_SENDER", "CLEARLINE_EMAIL_FROM", "CLEARLINE_GOOGLE_CLIENT_ID", "CLEARLINE_GOOGLE_CLIENT_SECRET", "CLEARLINE_ORIGIN"] as const;
let saved: Record<string, string | undefined>;
beforeEach(() => { saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])); for (const k of KEYS) delete process.env[k]; });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } vi.restoreAllMocks(); });

const msg = { to: "person@wool-world.example", subject: "Your Clearline sign-in code: 123456", text: "Your Clearline sign-in code is 123456.", kind: "sign_in_code" };

describe("the Resend sender", () => {
  it("posts one message to Resend with the key, the sender, an idempotency key and a timeout", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const s = resendSender({ apiKey: FAKE_KEY, fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{"id":"fictional"}', { status: 200 }); }) as never });
    await s.send(msg);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe(RESEND_ENDPOINT);
    expect(init.method).toBe("POST");
    const h = init.headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(h["idempotency-key"]).toBe(idempotencyKey(msg));
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toEqual({ from: DEFAULT_EMAIL_FROM, to: [msg.to], subject: msg.subject, text: msg.text, tags: [{ name: "kind", value: "sign_in_code" }] });
    // the same message keeps its key; a different one gets another
    expect(idempotencyKey(msg)).toBe(idempotencyKey({ ...msg }));
    expect(idempotencyKey({ ...msg, text: "other" })).not.toBe(idempotencyKey(msg));
  });

  it("a refusal throws naming only the status (never the key, the recipient or the body); a network failure or timeout too", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const refused = resendSender({ apiKey: FAKE_KEY, fetch: (async () => new Response(`{"message":"bad ${msg.to}"}`, { status: 422 })) as never });
    const e = await refused.send(msg).catch((x: unknown) => x as Error);
    expect(e).toBeInstanceOf(ResendRefused);
    expect((e as Error).message).toBe("clearline-email: Resend refused the message (HTTP 422)");
    const down = resendSender({ apiKey: FAKE_KEY, fetch: (async () => { throw new Error(`connect failed with ${FAKE_KEY} for ${msg.to}`); }) as never });
    const d = await down.send(msg).catch((x: unknown) => x as Error);
    expect((d as Error).message).toBe("clearline-email: Resend could not be reached");
    const slow = resendSender({ apiKey: FAKE_KEY, timeoutMs: 20, fetch: ((_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as never });
    await expect(slow.send(msg)).rejects.toBeInstanceOf(ResendRefused);
    for (const spy of [log, warn]) for (const c of spy.mock.calls) expect(JSON.stringify(c)).not.toMatch(new RegExp(`${FAKE_KEY}|${msg.to}|123456`));
  });

  it("refuses an invalid message before any request, and a bad sender address or an empty key at construction", async () => {
    const f = vi.fn();
    const s = resendSender({ apiKey: FAKE_KEY, fetch: f as never });
    await expect(s.send({ ...msg, to: "not an address" })).rejects.toThrow(/refused/);
    await expect(s.send({ ...msg, subject: "two\nlines" })).rejects.toThrow(/refused/);
    expect(f).not.toHaveBeenCalled();
    expect(() => resendSender({ apiKey: "  " })).toThrow(/empty/);
    expect(() => resendSender({ apiKey: FAKE_KEY, from: "Evil\r\nBcc: x@y.example" })).toThrow(/CLEARLINE_EMAIL_FROM/);
    expect(() => resendSender({ apiKey: FAKE_KEY, from: "Clearline <no-reply@clearlineconnect.org>" })).not.toThrow();
    expect(() => resendSender({ apiKey: FAKE_KEY, from: "no-reply@clearlineconnect.org" })).not.toThrow();
  });

  it("CLEARLINE_EMAIL_FROM sets the sender; unset, the default no-reply address", async () => {
    const bodies: string[] = [];
    const f = (async (_u: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response("{}", { status: 200 }); }) as never;
    await resendFromEnv({ RESEND_API_KEY: FAKE_KEY, CLEARLINE_EMAIL_FROM: "Clearline Pilot <pilot@clearlineconnect.org>" }, f)!.send(msg);
    await resendFromEnv({ RESEND_API_KEY: FAKE_KEY }, f)!.send(msg);
    expect(bodies.map((b) => JSON.parse(b).from)).toEqual(["Clearline Pilot <pilot@clearlineconnect.org>", "Clearline <no-reply@clearlineconnect.org>"]);
    expect(resendFromEnv({})).toBeNull();
  });
});

describe("which sender", () => {
  it("nothing set: disabled (invitations by link); RESEND_API_KEY: Resend for everything; the outbox wins over Resend", () => {
    expect(invitationSender()).toBeNull();
    expect(() => emailSender({ required: true })).toThrow(/No email sender/);
    process.env.RESEND_API_KEY = FAKE_KEY;
    const r = emailSender({ required: true });
    expect(r).not.toBe(outboxSender);
    expect(invitationSender()).not.toBeNull();
    process.env.CLEARLINE_EMAIL_SENDER = "outbox";
    expect(emailSender()).toBe(outboxSender);
    expect(invitationSender()).toBe(outboxSender);
  });
});

describe("the methods, and what the invitation e-mail says", () => {
  it("each method turns on only with its settings", () => {
    expect(signInMethods({})).toEqual({ password: true, google: false, emailCode: false });
    expect(signInMethods({ CLEARLINE_GOOGLE_CLIENT_ID: "x" })).toEqual({ password: true, google: false, emailCode: false });
    expect(signInMethods({ CLEARLINE_GOOGLE_CLIENT_ID: "x", CLEARLINE_GOOGLE_CLIENT_SECRET: "y", RESEND_API_KEY: FAKE_KEY })).toEqual({ password: true, google: true, emailCode: true });
    expect(signInMethods({ CLEARLINE_EMAIL_SENDER: "outbox" })).toEqual({ password: true, google: false, emailCode: true });
  });

  it("the invitation e-mail names only the methods that are on, and always keeps the link", () => {
    process.env.CLEARLINE_ORIGIN = "https://app.clearlineconnect.org";
    const make = () => invitationEmail({ to: "new@dragonbank.example", orgName: "Dragon Bank (fictional)", role: "viewer", token: "t".repeat(43), expiresAt: new Date("2026-12-06T10:00:00Z") }).text;
    const off = make();
    expect(off).not.toMatch(/Google|sign-in code/);
    expect(off).toContain("Open this link to choose your password and accept the invitation:");
    process.env.RESEND_API_KEY = FAKE_KEY;
    const code = make();
    expect(code).toContain('You can sign in with this address using "Email me a sign-in code" at https://app.clearlineconnect.org/control/sign-in: no password needed.');
    expect(code).not.toContain("Google");
    expect(code).toContain("Or open this link to choose a password and accept the invitation:");
    expect(code).toContain("https://app.clearlineconnect.org/control/invite#token=");
    process.env.CLEARLINE_GOOGLE_CLIENT_ID = "fictional-id"; process.env.CLEARLINE_GOOGLE_CLIENT_SECRET = "fictional-secret";
    expect(make()).toContain('"Sign in with Google" or "Email me a sign-in code"');
    delete process.env.RESEND_API_KEY;
    expect(invitationSignInLines()[0]).toContain('using "Sign in with Google" at');
  });

  it("the sign-in code e-mail holds the code and its lifetime only", () => {
    const m = signInCodeEmail("p@coatsrus.example", "042137", "https://app.clearlineconnect.org");
    expect(m).toMatchObject({ to: "p@coatsrus.example", kind: "sign_in_code", subject: "Your Clearline sign-in code: 042137" });
    expect(m.text).toContain("https://app.clearlineconnect.org/control/sign-in");
    expect(m.text).toContain("within 10 minutes. It works once.");
  });

  it("helpers: passwordless paths, addresses, fictional .invalid addresses", () => {
    expect(isPasswordlessPath("/sign-in/email-otp")).toBe("email_code");
    expect(isPasswordlessPath("/callback/:id")).toBe("google");
    expect(isPasswordlessPath("/sign-in/email")).toBeNull();
    expect(isPasswordlessPath(undefined)).toBeNull();
    expect(normaliseEmail("  A.B@Wool-World.EXAMPLE ")).toBe("a.b@wool-world.example");
    expect(normaliseEmail("a@b")).toBeNull();
    expect(normaliseEmail(42)).toBeNull();
    expect(neverSignsIn("x@sample-company.invalid")).toBe(true);
    expect(neverSignsIn("x@sample-company.INVALID")).toBe(true);
    expect(neverSignsIn("x@invalid.example")).toBe(false);
  });
});

describe("the sign-in page", () => {
  async function render(env: Record<string, string>, search: Record<string, string> = {}) {
    vi.resetModules();
    vi.doMock("next/headers", () => ({ headers: async () => new Headers() }));
    vi.doMock("@/server/auth", () => ({ currentPrincipal: async () => null }));
    vi.doMock("@/server/demo-build", () => ({ demoBuild: () => false }));
    Object.assign(process.env, env);
    try {
      const { default: SignInPage } = await import("../../src/app/control/sign-in/page");
      return renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve(search) }));
    } finally { vi.doUnmock("next/headers"); vi.doUnmock("@/server/auth"); vi.doUnmock("@/server/demo-build"); }
  }

  it("with no settings: exactly the password form, no new buttons (even with ?error=)", async () => {
    const html = await render({}, { error: "google" });
    expect(html).not.toMatch(/Google|sign-in code|data-testid="passwordless"/);
    expect(html).toContain('id="email"');
    expect(html).toContain('id="password"');
    expect(html).toContain("Use the account your administrator created for you.");
  });

  it("v4 08-login: the panel promises only what works today, and offers no SSO or demo button that leads nowhere (B75)", async () => {
    const html = await render({});
    expect(html).toContain("Read-only by design. Clearline never holds keys or moves funds.");
    expect(html).toContain("Reads USDC and USDT on Ethereum, and USDT on Tron.");
    expect(html).not.toMatch(/Solana|Base\b|SSO|Open demo|Create a workspace/);
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("with them on: Google and the e-mail code above the unchanged password form; ?error= shows one neutral message", async () => {
    const html = await render({ CLEARLINE_EMAIL_SENDER: "outbox", CLEARLINE_GOOGLE_CLIENT_ID: "fictional-id", CLEARLINE_GOOGLE_CLIENT_SECRET: "fictional-secret" }, { error: "account_not_linked" });
    expect(html).toContain("Sign in with Google");
    expect(html).toContain("Email me a sign-in code");
    expect(html).toContain("We couldn&#x27;t sign you in with that Google account.");
    expect(html).not.toContain("account_not_linked");
    expect(html.indexOf("Sign in with Google")).toBeLessThan(html.indexOf('id="password"'));
    // the password form keeps its labels; the code form is closed until asked for (no second "Email" field)
    expect(html.match(/<label[^>]*>Work email<\/label>/g)).toHaveLength(1);
    for (const k of KEYS) delete process.env[k];
    const codeOnly = await render({ CLEARLINE_EMAIL_SENDER: "outbox" });
    expect(codeOnly).toContain("Email me a sign-in code");
    expect(codeOnly).not.toContain("Google");
  });
});
