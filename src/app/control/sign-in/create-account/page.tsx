import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { currentPrincipal } from "@/server/auth";
import { AuthFrame } from "@/components/control/AuthFrame";
import { CreateAccountForm } from "@/components/control/create-account";
import { selfSignupEnabled, signUpMethods, turnstileKeys, turnstileOn, TURNSTILE_SCRIPT } from "@/lib/clearline/self-signup/config";
import { BASE_CURRENCIES, countryOptions, timeZoneOptions } from "@/lib/clearline/self-signup/countries";
import { PRIVACY_PATH, TERMS_ACCEPTANCE_TEXT, TERMS_PATH } from "@/lib/clearline/legal";
import { GOOGLE_SIGN_UP_ERROR } from "@/server/self-signup/signup";

export const metadata: Metadata = { title: "Create your account" };
export const dynamic = "force-dynamic";

/**
 * v1/self-serve part A: self sign-up (docs/self-serve/SIGN_UP.md). Exists only while CLEARLINE_SELF_SIGNUP=1 and at
 * least one way to create an account can work here; otherwise a 404, exactly as before. Public (under
 * /control/sign-in); a signed-in person goes to Control instead.
 */
export default async function CreateAccountPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  if (!selfSignupEnabled()) notFound();
  const h = await headers();
  if (await currentPrincipal(h)) redirect("/control/home");
  const m = signUpMethods();
  const turnstile = turnstileOn() ? turnstileKeys()!.siteKey : null;
  const googleError = m.google && (await searchParams).error ? GOOGLE_SIGN_UP_ERROR : null;
  return (
    <AuthFrame title="Create your account" eyebrow="Clearline Control"
      lede="Set up your own organisation in Clearline. You become its Admin, and you can also look around a shared sample company with fictional data."
      foot={<p>Private pilot. Upload only sample or anonymised data until a data agreement is signed.</p>}>
      {turnstile ? <script src={TURNSTILE_SCRIPT} nonce={h.get("x-nonce") ?? undefined} async defer /> : null}
      <CreateAccountForm
        methods={m}
        countries={countryOptions()}
        timeZones={timeZoneOptions()}
        currencies={BASE_CURRENCIES}
        terms={{ text: TERMS_ACCEPTANCE_TEXT, termsPath: TERMS_PATH, privacyPath: PRIVACY_PATH }}
        turnstileSiteKey={turnstile}
        googleError={googleError}
        signInPath="/control/sign-in"
      />
    </AuthFrame>
  );
}
