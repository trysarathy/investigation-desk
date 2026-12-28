import type { SignInMethods } from "@/server/auth-methods";

/**
 * v4 brief §9 "SSO-ready auth structure" (B269): the "How people sign in" lines of "How Clearline handles your data"
 * (/control/merchant/data-security). Read from the sign-in methods this server offers right now (auth-methods.ts),
 * never assumed. Pure text (no "server-only"), tested in tests/sign-in-facts.test.ts.
 *
 * Why the structure is SSO-ready, in one place (docs/ARCHITECTURE.md §9 says the same): every way of signing in goes
 * through one auth layer (Better Auth), which keeps one `account` row per user and sign-in provider. Roles and entity
 * scope live on the membership, never on the sign-in method. So a company identity provider (SAML or OIDC) would be one
 * more provider row, and nobody's role or access would change. It is not built yet and this page says so.
 */
export interface SignInLine { id: "password" | "google" | "email-code" | "session" | "sso"; label: string; state: "on" | "off"; detail: string }

/** Absolute session length shown to members. Kept equal to SESSION_SECONDS in src/server/auth.ts (test checks). */
export const SESSION_HOURS = 8;

/** Kept equal to SIGN_IN_CODE_MINUTES in src/server/passwordless.ts (test checks). */
export const SIGN_IN_CODE_MINUTES_SHOWN = 10;

export const SSO_NOT_BUILT = "Single sign-on with your company's identity provider (SAML or OIDC): not built yet. Roles belong to the membership, not to the way someone signs in, so adding it would change nobody's access.";

export function signInLines(m: SignInMethods): SignInLine[] {
  return [
    { id: "password", label: "Email and password", state: "on", detail: "On. Every account can use it." },
    { id: "google", label: "Sign in with Google", state: m.google ? "on" : "off", detail: m.google ? "On for this server." : "Off for this server." },
    { id: "email-code", label: "Email me a sign-in code", state: m.emailCode ? "on" : "off", detail: m.emailCode ? `On for this server. A code expires after ${SIGN_IN_CODE_MINUTES_SHOWN} minutes.` : "Off for this server." },
    { id: "session", label: "Sessions", state: "on", detail: `End ${SESSION_HOURS} hours after sign-in, however active you are. You can end your other sessions under Security.` },
    { id: "sso", label: "Single sign-on (SAML or OIDC)", state: "off", detail: "Not built yet." },
  ];
}
