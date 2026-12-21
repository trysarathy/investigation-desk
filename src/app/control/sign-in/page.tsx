import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { currentPrincipal } from "@/server/auth";
import { SignInForm } from "@/components/control/forms";
import { PasswordlessSignIn } from "@/components/control/passwordless";
import { AuthFrame } from "@/components/control/AuthFrame";
import { DEMO_PATH } from "@/lib/clearline/public-demo";
import x from "@/components/control/screens.module.css";
import { publicDemoOn } from "@/server/public-demo";
import { demoBuild } from "@/server/demo-build";
import { signInMethods } from "@/server/auth-methods";
import { GOOGLE_ERROR } from "@/server/passwordless";
import { DEMO_DATA_LABEL } from "@/lib/clearline/data-mode";
import { selfSignupEnabled, SIGN_UP_PATH } from "@/lib/clearline/self-signup/config";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Accounts are created by an administrator or by an invitation; there is no sign-up. v1/email-access: where the
 * deployment has them on, an invited person can also sign in with Google or an e-mail code (src/server/auth-methods.ts);
 * with neither on, only the password form shows. v1/self-serve: while self sign-up is on (CLEARLINE_SELF_SIGNUP=1 and a
 * way to sign up works), a "Create a workspace" link leads to its own page; signing in here is unchanged. v4 P1 (mockup
 * 08-login): "Explore the demo workspace" opens the sample company read only, with no account.
 */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string | string[]; demo?: string | string[] }> }) {
  if (await currentPrincipal(await headers())) redirect("/control");
  const m = signInMethods();
  const signUp = selfSignupEnabled();
  // Any failed Google sign-in (refused address, cancelled, expired) comes back with ?error=…: one neutral message.
  const googleError = m.google && (await searchParams).error ? GOOGLE_ERROR : null;
  const demoState = (await searchParams).demo;
  const demoNote = demoState === "preparing" ? "The demo workspace is still being prepared. Please try again later."
    : demoState === "busy" ? "The demo was opened many times from your network. Please try again in ten minutes." : null;
  return (
    <AuthFrame title="Sign in to Clearline"
      lede={signUp ? <><span data-testid="create-account-link">New here? <a href={SIGN_UP_PATH}>Create a workspace</a>.</span> Invited? Use the address your invitation was sent to.</>
        : m.google || m.emailCode ? "Use the address your invitation was sent to, or the account your administrator created for you."
        : "Use the account your administrator created for you."}
      foot={<>
        <p>Sign-in attempts are limited. Admins, Approvers and Auditors also need a second factor.</p>
        {/* A hosted pilot (CLEARLINE_PILOT_BANNER set) is not "fictional": its customers sign in with their own data. */}
        {process.env.CLEARLINE_PILOT_BANNER?.trim() ? null : <p data-testid="staging-note">Private staging. Every organisation, person and payment here is fictional.</p>}
        {demoBuild() ? <p data-testid="data-label">{DEMO_DATA_LABEL}: sign in with one of the demo logins that <code>npm run demo</code> printed.</p> : null}
      </>}>
      {m.google || m.emailCode ? <PasswordlessSignIn google={m.google} emailCode={m.emailCode} googleError={googleError} /> : null}
      <SignInForm />
      {publicDemoOn() ? (
        <section className={x.authDemo} aria-labelledby="demo-title" data-testid="demo-card">
          <div>
            <h2 id="demo-title">Explore the demo workspace</h2>
            {demoNote ? <p role="status">{demoNote}</p> : <p>Sample data · fictional company · no sign-up · read only</p>}
          </div>
          <a className={x.authDemoOpen} href={DEMO_PATH}>Open demo <span aria-hidden="true">→</span></a>
        </section>
      ) : null}
    </AuthFrame>
  );
}
