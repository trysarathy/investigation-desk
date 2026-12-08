import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { currentPrincipal } from "@/server/auth";
import { SignInForm } from "@/components/control/forms";
import { PasswordlessSignIn } from "@/components/control/passwordless";
import { AuthFrame } from "@/components/control/AuthFrame";
import styles from "@/components/control/passwordless.module.css";
import { demoBuild } from "@/server/demo-build";
import { signInMethods } from "@/server/auth-methods";
import { GOOGLE_ERROR } from "@/server/passwordless";
import { DEMO_DATA_LABEL } from "@/lib/clearline/data-mode";
import { selfSignupEnabled, SIGN_UP_PATH } from "@/lib/clearline/self-signup/config";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Accounts are created by an administrator or by an invitation; there is no sign-up. v1/email-access: where the
 * deployment has them on, an invited person can also sign in with Google or an e-mail code (src/server/auth-methods.ts);
 * with neither on, this page is exactly as before. v1/self-serve: while self sign-up is on (CLEARLINE_SELF_SIGNUP=1 and a
 * way to sign up works), a secondary "Create your account" link leads to its own page; signing in here is unchanged.
 */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  if (await currentPrincipal(await headers())) redirect("/control");
  const m = signInMethods();
  // Any failed Google sign-in (refused address, cancelled, expired) comes back with ?error=…: one neutral message.
  const googleError = m.google && (await searchParams).error ? GOOGLE_ERROR : null;
  return (
    <AuthFrame title="Clearline Control" eyebrow="Sign in" lede={m.google || m.emailCode ? "Sign in with the address your invitation was sent to, or with the account your administrator created for you." : "Sign in with the account your administrator created for you."}
      foot={<>
        {/* A hosted pilot (CLEARLINE_PILOT_BANNER set) is not "fictional": its customers sign in with their own data. */}
        {process.env.CLEARLINE_PILOT_BANNER?.trim() ? null : <p data-testid="staging-note">Private staging. Every organisation, person and payment here is fictional.</p>}
        {demoBuild() ? <p data-testid="data-label">{DEMO_DATA_LABEL}: sign in with one of the demo logins that <code>npm run demo</code> printed.</p> : null}
      </>}>
      {m.google || m.emailCode ? <PasswordlessSignIn google={m.google} emailCode={m.emailCode} googleError={googleError} /> : null}
      <SignInForm />
      {selfSignupEnabled() ? <p className={styles.signUp} data-testid="create-account-link">New to Clearline? <a href={SIGN_UP_PATH}>Create your account</a></p> : null}
    </AuthFrame>
  );
}
