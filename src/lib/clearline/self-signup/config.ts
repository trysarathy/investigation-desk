/**
 * v1/self-serve part A: whether SELF SIGN-UP is on, and which ways to create an account this deployment can actually
 * offer. Dependency-free (no "server-only" import) so tests, scripts and the middleware can call it with an explicit
 * environment.
 *
 *   CLEARLINE_SELF_SIGNUP=1     self sign-up is on. Anything else (unset, "0", "true"): off, and the sign-in page,
 *                               the APIs and the sign-in hooks are exactly as before (every new endpoint is a 404).
 *   Continue with Google        also needs CLEARLINE_GOOGLE_CLIENT_ID and CLEARLINE_GOOGLE_CLIENT_SECRET
 *   Email me a code / password  also need an e-mail sender: RESEND_API_KEY, or CLEARLINE_EMAIL_SENDER=outbox (local)
 *   every method                also needs the provisioning login (DATABASE_PROVISIONING_URL, or the Neon logins),
 *                               which creates the organisation (prov_selfserve_signup, drizzle/0101)
 *
 * With self sign-up on but no method able to work, "Create your account" is not shown at all and the endpoints answer
 * 404, exactly as when it is off (docs/self-serve/SIGN_UP.md).
 *
 * Cloudflare Turnstile on the sign-up form is on ONLY when both CLEARLINE_TURNSTILE_SITE_KEY and
 * CLEARLINE_TURNSTILE_SECRET_KEY are set.
 */
type Env = Readonly<Record<string, string | undefined>>;

export interface SignUpMethods { google: boolean; emailCode: boolean; password: boolean }

export const selfSignupFlag = (env: Env = process.env) => env.CLEARLINE_SELF_SIGNUP === "1";
const googleOn = (env: Env) => !!env.CLEARLINE_GOOGLE_CLIENT_ID?.trim() && !!env.CLEARLINE_GOOGLE_CLIENT_SECRET?.trim();
const emailOn = (env: Env) => !!env.RESEND_API_KEY?.trim() || env.CLEARLINE_EMAIL_SENDER === "outbox";
const provisioningOn = (env: Env) => !!env.DATABASE_PROVISIONING_URL?.trim() || env.CLEARLINE_DB_FROM_NEON === "1";

/** The ways to create an account that can work here (all false while self sign-up is off). */
export function signUpMethods(env: Env = process.env): SignUpMethods {
  const on = selfSignupFlag(env) && provisioningOn(env);
  return { google: on && googleOn(env), emailCode: on && emailOn(env), password: on && emailOn(env) };
}

/** Self sign-up is on AND at least one way to create an account can work: only then does anything new exist. */
export function selfSignupEnabled(env: Env = process.env): boolean {
  const m = signUpMethods(env);
  return m.google || m.emailCode || m.password;
}

/** Turnstile's keys when both are set (the secret is only ever read on the server). */
export function turnstileKeys(env: Env = process.env): { siteKey: string; secretKey: string } | null {
  const siteKey = env.CLEARLINE_TURNSTILE_SITE_KEY?.trim(), secretKey = env.CLEARLINE_TURNSTILE_SECRET_KEY?.trim();
  return siteKey && secretKey ? { siteKey, secretKey } : null;
}

/** Turnstile is on for the sign-up form (self sign-up on and both keys set). */
export const turnstileOn = (env: Env = process.env) => selfSignupEnabled(env) && !!turnstileKeys(env);

/** Cloudflare's Turnstile origin: its script and its challenge frame (the CSP allows it on the sign-up page only, when on). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const TURNSTILE_SCRIPT = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;
export const TURNSTILE_VERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;

/** The sign-up page. Under /control/sign-in, so it is public like the sign-in page (src/middleware.ts). */
export const SIGN_UP_PATH = "/control/sign-in/create-account";
