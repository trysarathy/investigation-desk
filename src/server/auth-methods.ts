/**
 * v1/email-access: which sign-in methods this deployment offers. Each passwordless method turns on only when its
 * settings are present; with none of them set the app behaves exactly as before (email + password only).
 *
 *   Sign in with Google      CLEARLINE_GOOGLE_CLIENT_ID and CLEARLINE_GOOGLE_CLIENT_SECRET
 *   Email me a sign-in code  an e-mail sender: RESEND_API_KEY (Resend), or CLEARLINE_EMAIL_SENDER=outbox (local only)
 *
 * Dependency-free (no "server-only" import) so tests and scripts can call it with an explicit environment.
 */
export interface SignInMethods { password: true; google: boolean; emailCode: boolean }

type Env = Record<string, string | undefined>;

export const googleConfigured = (env: Env = process.env) => !!env.CLEARLINE_GOOGLE_CLIENT_ID?.trim() && !!env.CLEARLINE_GOOGLE_CLIENT_SECRET?.trim();
export const resendConfigured = (env: Env = process.env) => !!env.RESEND_API_KEY?.trim();
export const emailSenderConfigured = (env: Env = process.env) => resendConfigured(env) || env.CLEARLINE_EMAIL_SENDER === "outbox";

export function signInMethods(env: Env = process.env): SignInMethods {
  return { password: true, google: googleConfigured(env), emailCode: emailSenderConfigured(env) };
}
