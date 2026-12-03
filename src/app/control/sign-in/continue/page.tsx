import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuthFrame } from "@/components/control/AuthFrame";
import { ContinueToControl } from "@/components/control/passwordless";
import { signInMethods } from "@/server/auth-methods";

export const metadata: Metadata = { title: "Signing you in" };

/**
 * v1/email-access: where "Sign in with Google" lands. Google's redirect is a cross-site navigation, and the session
 * cookie is SameSite=Strict, so it is not sent on this first request; this page then continues with a same-site
 * navigation (which sends it). It reads nothing and shows nothing about the person. 404 while Google is off.
 */
export default function ContinuePage() {
  if (!signInMethods().google) notFound();
  return (
    <AuthFrame title="Signing you in" eyebrow="Sign in" lede="One moment: taking you to Clearline Control.">
      <ContinueToControl />
    </AuthFrame>
  );
}
