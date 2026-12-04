import "server-only";
import { toNextJsHandler } from "better-auth/next-js";
import { after } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { auth, currentSession, pendingSecondFactorUser, readSignedCookie, type SessionInfo } from "./auth";
import { freshlyAuthenticated, TRUSTED_IP_HEADER } from "./auth-constants";
import { clientIp } from "./client-ip";
import { database } from "./db/client";
import { accounts, sessions } from "./db/schema";
import { signInMethods } from "./auth-methods";
import { GENERIC_CODE_ERROR, NEUTRAL_CODE_SENT, normaliseEmail, signInEligible } from "./passwordless";
import { json, sameOriginOrNull } from "./http";
import { clear, count, underLimit } from "./rate-limit";
import { recordSignInResult, signInAllowed } from "./signin-limit";
import { selfSignupEnabled, SIGN_UP_PATH } from "@/lib/clearline/self-signup/config";
import { orgSelectionCookie } from "./org-cookie";

/**
 * Every request to /api/auth/* (v1 phase 1.2). In order:
 * 1. an ALLOW-LIST of Better Auth endpoints: anything else (sign-up, change-email, Better Auth's stateless e-mail
 *    verification, disabling two-factor without Clearline's checks, listing session tokens, …) is a 404;
 * 2. the exact-Origin CSRF check on every POST;
 * 3. the client address from TRUSTED configuration only (src/server/client-ip.ts), passed to Better Auth in a header
 *    the client cannot set (any client copy is removed);
 * 4. database-backed attempt limits per account and per address (src/server/rate-limit.ts, src/server/signin-limit.ts);
 * 5. after a successful second factor inside an existing session (a step-up), the session is stamped.
 *
 * v1/email-access: the passwordless endpoints are on the allow-list ONLY while their method is on
 * (src/server/auth-methods.ts); otherwise they answer 404 like any other unknown path:
 *   POST /email-otp/send-verification-otp  (type sign-in only)  always the same 200 neutral answer;
 *   POST /sign-in/email-otp                                     one generic refusal for every failure;
 *   POST /sign-in/social                   (provider google only, fixed callback URLs)
 *   GET  /callback/google
 *
 * v1/self-serve: "Create your account" (src/server/self-signup) is on the allow-list ONLY while self sign-up is on
 * (CLEARLINE_SELF_SIGNUP=1 and at least one way to sign up can work); otherwise both paths are 404s:
 *   POST /clearline/create-account/start    the form; its own limits, Turnstile, a neutral answer for an address
 *   POST /clearline/create-account/verify   the e-mailed code; creates the account and the organisation, then the session
 */
const BASE = "/api/auth";
const MAX_BODY = 64 * 1024;
const tooMany = (message: string) => json(429, { error: { code: "TOO_MANY_ATTEMPTS", message } });
const notFound = () => json(404, { error: { code: "NOT_FOUND", message: "Not found." } });
const GENERIC_RESET = { status: true, message: "If this address belongs to an account with a verified e-mail address, a reset link is on its way." };

const POST_ALLOWED = new Set([
  "/sign-in/email", "/sign-out",
  "/two-factor/enable", "/two-factor/verify-totp", "/two-factor/verify-backup-code", "/two-factor/generate-backup-codes",
  "/request-password-reset", "/reset-password",
  "/clearline/passkey/register-options", "/clearline/passkey/register",
  "/clearline/passkey/sign-in-options", "/clearline/passkey/sign-in",
  "/clearline/passkey/step-up-options", "/clearline/passkey/step-up",
]);
const GET_ALLOWED = new Set(["/ok"]);
const CODE_PATHS = new Set(["/email-otp/send-verification-otp", "/sign-in/email-otp"]);
const GOOGLE_POST = "/sign-in/social";
const GOOGLE_GET = "/callback/google";
const SIGN_UP_PATHS = new Set(["/clearline/create-account/start", "/clearline/create-account/verify"]);
const postAllowed = (path: string) => {
  if (POST_ALLOWED.has(path)) return true;
  const m = signInMethods();
  return (m.emailCode && CODE_PATHS.has(path)) || (m.google && path === GOOGLE_POST) || (SIGN_UP_PATHS.has(path) && selfSignupEnabled());
};
const getAllowed = (path: string) => GET_ALLOWED.has(path) || (path === GOOGLE_GET && signInMethods().google);
const codeRefused = () => json(400, { error: { code: "INVALID_CODE", message: GENERIC_CODE_ERROR } });

/**
 * Timing: the answer to "send me a code" must not reveal whether the address is invited. The whole decision (the
 * eligibility check, the code, the e-mail) runs as one piece of work; the answer waits until that work is done or the
 * floor has passed, whichever is first, and never comes earlier than the floor. Work still running then finishes in
 * the background (`after`, so a serverless instance stays up for it).
 */
let sendFloorMs = 1500;
let sendAwaitAll = false;
const pendingSends = new Set<Promise<void>>();
/** Tests only: the floor, and whether the answer waits for the whole send (so a test can read the outbox at once). */
export function setCodeSendTimingForTests(o: { floorMs: number; awaitAll: boolean }) { sendFloorMs = o.floorMs; sendAwaitAll = o.awaitAll; }
/** Tests only: wait for every send still running. */
export async function settleCodeSendsForTests() { await Promise.allSettled([...pendingSends]); }
async function answerAfterFloor(work: Promise<void>, started: number): Promise<void> {
  const tracked = work.catch((e) => { console.error(JSON.stringify({ event: "sign_in_code_send_failed", error: e instanceof Error ? e.name : "unknown" })); });
  pendingSends.add(tracked);
  void tracked.finally(() => pendingSends.delete(tracked));
  if (sendAwaitAll) await tracked;
  else {
    try { after(() => tracked); } catch { /* outside a request scope (tests, scripts): the promise still completes */ }
    await Promise.race([tracked, new Promise((r) => setTimeout(r, Math.max(0, sendFloorMs - (Date.now() - started))))]);
  }
  const left = sendFloorMs - (Date.now() - started);
  if (left > 0) await new Promise((r) => setTimeout(r, left));
}

/** Whether the user has a password (a credential account); a user who only ever signed in without one has none. */
async function hasPassword(userId: string): Promise<boolean> {
  const r = await database().select({ id: accounts.id }).from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.providerId, "credential"), isNotNull(accounts.password))).limit(1);
  return r.length > 0;
}
/** Second-factor checks: limited per account and per address; a success inside a session is a step-up. */
const MFA_CHECKS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code", "/clearline/passkey/sign-in", "/clearline/passkey/step-up"]);

const endpoint = (req: Request) => {
  const p = new URL(req.url).pathname;
  return p.startsWith(`${BASE}/`) ? p.slice(BASE.length) : null;
};

/** A copy of the request with the trusted client-address header (and nothing the client claimed under that name). */
function forward(req: Request, body: string | null, ip: string | null): Request {
  const h = new Headers(req.headers);
  h.delete(TRUSTED_IP_HEADER);
  if (ip) h.set(TRUSTED_IP_HEADER, ip);
  return new Request(req.url, { method: req.method, headers: h, body: body ?? undefined });
}

async function readBody(req: Request): Promise<{ text: string; json: Record<string, unknown> } | Response> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY) return json(413, { error: { code: "BODY_TOO_LARGE", message: "The request body is too large." } });
  const text = await req.text();
  if (text.length > MAX_BODY) return json(413, { error: { code: "BODY_TOO_LARGE", message: "The request body is too large." } });
  let parsed: unknown = {};
  if (text) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
  return { text, json: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {} };
}

export async function authGET(req: Request): Promise<Response> {
  const path = endpoint(req);
  if (!path || !getAllowed(path)) return notFound();
  return toNextJsHandler(auth()).GET(forward(req, null, clientIp(req.headers)));
}

export async function authPOST(req: Request): Promise<Response> {
  const path = endpoint(req);
  if (!path || !postAllowed(path)) return notFound();
  const refused = sameOriginOrNull(req);
  if (refused) return refused;
  const read = await readBody(req);
  if (read instanceof Response) return read;
  const ip = clientIp(req.headers);
  const call = (body: Record<string, unknown> | string = read.text) => toNextJsHandler(auth()).POST(forward(req, typeof body === "string" ? body : JSON.stringify(body), ip));

  if (path === "/sign-in/email") {
    const email = typeof read.json.email === "string" ? read.json.email : "";
    if (!(await underLimit("sign_in_ip", ip))) return tooMany("Too many failed sign-ins from this network. Try again in 15 minutes.");
    if (email && !(await signInAllowed(email))) return tooMany("Too many failed sign-ins for this account. Try again in 15 minutes.");
    const res = await call();
    if (email) await recordSignInResult(email, res.status === 200);
    if (res.status !== 200) await count("sign_in_ip", ip);
    return res;
  }

  if (path === "/request-password-reset") {
    // Over either limit the person sees nothing different about the account: the address limit says so plainly
    // (it reveals nothing about any account), the account limit answers exactly as a normal request does.
    if (!(await underLimit("reset_request_ip", ip))) return tooMany("Too many reset requests from this network. Try again in an hour.");
    await count("reset_request_ip", ip);
    const email = typeof read.json.email === "string" ? read.json.email.trim().toLowerCase() : "";
    if (!email || email.length > 254) return json(400, { error: { code: "INVALID_EMAIL", message: "Enter your e-mail address." } });
    const accountOk = await underLimit("reset_request_account", email);
    await count("reset_request_account", email);
    if (accountOk) {
      const res = await call({ email });
      if (res.status === 429) return res;
      if (res.status !== 200) return json(400, { error: { code: "INVALID_EMAIL", message: "Enter your e-mail address." } });
    }
    return json(200, GENERIC_RESET);
  }

  if (path === "/reset-password") {
    if (!(await underLimit("reset_submit_ip", ip))) return tooMany("Too many attempts. Try again in 15 minutes.");
    const res = await call({ token: read.json.token, newPassword: read.json.newPassword });
    if (res.status !== 200) await count("reset_submit_ip", ip);
    return res;
  }

  // ---- v1/email-access: Email me a sign-in code ----------------------------------------------------------------
  if (path === "/email-otp/send-verification-otp") {
    // The address limit says so plainly (it reveals nothing about any account); every other outcome (sent, not
    // invited, unknown, a fictional ".invalid" address, over the per-address limit) is the SAME 200 answer.
    const started = Date.now();
    if (!(await underLimit("code_send_ip", ip))) return tooMany("Too many code requests from this network. Try again in an hour.");
    await count("code_send_ip", ip);
    const email = normaliseEmail(read.json.email);
    if (!email) return json(400, { error: { code: "INVALID_EMAIL", message: "Enter your e-mail address." } });
    const accountOk = await underLimit("code_send_account", email);
    await count("code_send_account", email);
    const work = accountOk ? (async () => {
      if (!(await signInEligible(email))) return;
      const res = await call({ email, type: "sign-in" });
      if (res.status !== 200) throw new Error(`sign-in code not created (HTTP ${res.status})`);
    })() : Promise.resolve();
    await answerAfterFloor(work, started);
    return json(200, { status: true, message: NEUTRAL_CODE_SENT });
  }

  if (path === "/sign-in/email-otp") {
    // One generic refusal for a wrong, expired, used or unknown code, an address that is not invited and a code
    // that has had too many wrong guesses. Failures are limited per address and per network.
    if (!(await underLimit("code_verify_ip", ip))) return tooMany("Too many attempts from this network. Try again in 15 minutes.");
    const email = normaliseEmail(read.json.email);
    const otp = typeof read.json.otp === "string" ? read.json.otp.replace(/\s/g, "") : "";
    if (!email || !/^[0-9]{6}$/.test(otp)) { await count("code_verify_ip", ip); return codeRefused(); }
    if (!(await underLimit("code_verify_account", email))) return tooMany("Too many attempts for this address. Try again in 15 minutes.");
    const res = await call({ email, otp });
    if (res.status === 200) { await clear("code_verify_account", email); return res; }
    if (res.status === 429) return tooMany("Too many attempts. Try again in a few minutes.");
    await count("code_verify_account", email);
    await count("code_verify_ip", ip);
    return codeRefused();
  }

  // ---- v1/self-serve: Create your account (the form, then the e-mailed code) ---------------------------------------
  if (SIGN_UP_PATHS.has(path)) {
    const res = await call();
    // after the code: the new organisation is selected (the same selection cookie as /api/control/org)
    if (path === "/clearline/create-account/verify" && res.status === 200) {
      const slug = ((await res.clone().json().catch(() => null)) as { orgSlug?: unknown } | null)?.orgSlug;
      if (typeof slug === "string" && /^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) res.headers.append("set-cookie", orgSelectionCookie(slug));
    }
    return res;
  }

  // ---- v1/email-access: Sign in with Google (the start; the provider returns to GET /callback/google) ------------
  if (path === GOOGLE_POST) {
    if (!(await underLimit("google_start_ip", ip))) return tooMany("Too many sign-in attempts from this network. Try again in 15 minutes.");
    await count("google_start_ip", ip);
    const origin = (process.env.CLEARLINE_ORIGIN ?? "").replace(/\/$/, "");
    // v1/self-serve: a failed Google sign-UP (this browser carries a sign-up ticket) comes back to the sign-up page.
    const signingUp = selfSignupEnabled() && !!readSignedCookie(req.headers, "signup");
    // Fixed body: Google only, Clearline's own pages only, no id-token sign-in, no extra scopes, no sign-up request.
    return call({ provider: "google", callbackURL: `${origin}/control/sign-in/continue`, errorCallbackURL: `${origin}${signingUp ? `${SIGN_UP_PATH}?error=google` : "/control/sign-in?error=google"}`, disableRedirect: false });
  }

  // Everything below acts for a known user: the session's, or the one waiting for a second factor.
  const session = await currentSession(req.headers);

  if (path === "/two-factor/enable" || path === "/two-factor/generate-backup-codes") {
    if (!session) return json(401, { error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
    // v1/email-access: a user without a password (signed in by Google or a code) proves it is them by a FRESH sign-in
    // (within 10 minutes) instead; anyone with a password still gives it, exactly as before.
    if (signInMethods().google || signInMethods().emailCode) {
      if (!(await hasPassword(session.principal.userId))) {
        if (!freshlyAuthenticated(session)) return json(403, { error: { code: "REAUTHENTICATION_REQUIRED", message: "Sign out and sign in again, then do this within 10 minutes." } });
        return call(path === "/two-factor/enable" ? { method: "totp" } : {});
      }
    }
    // These take the password: the per-account password limit applies, so a stolen session cannot guess it.
    if (!(await signInAllowed(session.principal.email))) return tooMany("Too many wrong passwords for this account. Try again in 15 minutes.");
    if (path === "/two-factor/generate-backup-codes" && !freshlyAuthenticated(session)) return json(403, { error: { code: "REAUTHENTICATION_REQUIRED", message: "Confirm it is you first." } });
    const body = path === "/two-factor/enable" ? { password: read.json.password, method: "totp" } : { password: read.json.password };
    const res = await call(body);
    const wrongPassword = res.status === 400 && /INVALID_PASSWORD/.test(await res.clone().text());
    if (wrongPassword) await recordSignInResult(session.principal.email, false);
    return res;
  }

  if (MFA_CHECKS.has(path)) {
    const userId = session?.principal.userId ?? (path === "/clearline/passkey/sign-in" || path.startsWith("/two-factor/") ? await pendingSecondFactorUser(req.headers) : null);
    if (!userId) return json(401, { error: { code: "UNAUTHENTICATED", message: "Sign in with your password first." } });
    if (!(await underLimit("mfa_account", userId)) || !(await underLimit("mfa_ip", ip))) return tooMany("Too many failed attempts. Try again in 15 minutes.");
    let body: Record<string, unknown> | string = read.text;
    if (path === "/two-factor/verify-totp" || path === "/two-factor/verify-backup-code") {
      const code = typeof read.json.code === "string" ? read.json.code.trim() : "";
      // A TOTP code is accepted once: a code seen (stolen, shoulder-surfed) is useless for the rest of its window.
      if (path === "/two-factor/verify-totp" && !(await underLimit("totp_used", `${userId}:${code}`))) {
        await count("mfa_account", userId); await count("mfa_ip", ip);
        return json(401, { code: "INVALID_CODE", message: "Invalid code" });
      }
      body = { code }; // never "trust this device"
    }
    const res = await call(body);
    if (res.status === 200) {
      await clear("mfa_account", userId);
      if (path === "/two-factor/verify-totp") await count("totp_used", `${userId}:${typeof read.json.code === "string" ? read.json.code.trim() : ""}`);
      if (session) await stampStepUp(session);
    } else if (res.status !== 429) {
      await count("mfa_account", userId);
      await count("mfa_ip", ip);
    }
    return res;
  }

  // v1/self-serve: the FIRST passkey of a user with no second factor yet makes this session MFA-verified (the ceremony
  // required user verification, exactly like confirming a new authenticator app with its first code).
  if (path === "/clearline/passkey/register" && session) {
    const res = await call();
    if (res.status === 200 && !session.mfaEnrolled) await stampStepUp(session);
    return res;
  }

  return call();
}

/** A second factor proved inside a session: the session is MFA-verified and freshly re-authenticated. */
async function stampStepUp(s: SessionInfo): Promise<void> {
  const now = new Date();
  await database().update(sessions).set({ mfaVerifiedAt: now, reauthenticatedAt: now }).where(eq(sessions.id, s.sessionId));
}
