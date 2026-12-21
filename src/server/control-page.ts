import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { currentSession } from "./auth";
import { assertMfaGate, MfaRequired } from "./mfa-gate";
import { ORG_COOKIE } from "./control-http";
import { rememberSession } from "./session-proof";
import { AccessDenied, resolveTenant, type TenantContext } from "./tenant";
import { noteActivity } from "./self-serve/workspace";
import { DEMO_PATH } from "@/lib/clearline/public-demo";
import { demoContext, demoSessionOf } from "./public-demo";

/**
 * The tenant context for a /control page, once per request. No session → redirect to sign-in. The `clearline_org`
 * cookie only selects among the user's own memberships (then the MFA gate); a cookie naming any other organisation is a 404 (as in the
 * API), so a page never reveals whether that organisation exists.
 */
export const pageContext = cache(async (): Promise<TenantContext> => {
  const h = await headers();
  const s = await currentSession(h);
  if (!s) {
    // v4 P1: a public demo visitor (no account) reads the sample company, and only it
    if (!demoSessionOf(h)) redirect("/control/sign-in");
    const demo = await demoContext();
    if (!demo) redirect(DEMO_PATH); // the sample company was replaced since: open the current one
    return demo;
  }
  const slug = (await cookies()).get(ORG_COOKIE)?.value || undefined;
  let ctx: TenantContext;
  try {
    ctx = await resolveTenant(s.principal, slug);
  } catch (e) {
    if (e instanceof AccessDenied && e.status === 404) notFound();
    // v1 phase 1.1: a signed-in person with no organisation (e.g. a platform operator) goes to the platform console,
    // which is itself a not-found page unless the console is on and the person is an operator.
    if (e instanceof AccessDenied && e.status === 403 && process.env.CLEARLINE_PLATFORM_CONSOLE === "1") redirect("/control/platform");
    throw e;
  }
  // The MFA gate (src/server/mfa-gate.ts): a member who must set up or prove a second factor goes to the Security page.
  try {
    await assertMfaGate(s, ctx);
  } catch (e) {
    if (e instanceof MfaRequired) redirect(e.code === "MFA_ENROLLMENT_REQUIRED" ? "/control/security?required=enrol" : "/control/security?required=verify");
    throw e;
  }
  rememberSession(ctx, s);
  // v1/self-serve: a member's use of a self-serve workspace keeps it (last activity, at most hourly; nothing for others)
  await noteActivity(ctx);
  return ctx;
});

/** Runs a service read and turns its 404 into the page's not-found answer. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) {
    if (e instanceof AccessDenied && e.status === 404) notFound();
    throw e;
  }
}
