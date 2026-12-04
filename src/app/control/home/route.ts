import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "@/server/auth";
import { ORG_COOKIE } from "@/server/control-http";
import { pageContext } from "@/server/control-page";
import { orgKind } from "@/server/merchant-ui";
import { myOrgs } from "@/server/my-orgs";
import { ORG_COOKIE_MAX_AGE, orgCookieSecure } from "@/server/org-cookie";
import { landingOrg } from "@/lib/clearline/sample/orgs";
import { ownSelfServeLanding } from "@/server/self-signup/org";

export const dynamic = "force-dynamic";

/** notFound() from pageContext (e.g. an organisation cookie left from another sign-in): the page answers it as before. */
const isNotFound = (e: unknown) => typeof (e as { digest?: unknown })?.digest === "string" && (e as { digest: string }).digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404");

/**
 * design-fluid: where a person lands after signing in. The same decision as the Overview page, answered as a real
 * redirect (the root loading skeleton would otherwise stream a page's redirect late, after a 200).
 */
export async function GET() {
  // v1/email-access part C: with no organisation selected (a fresh sign-in), a person who belongs to a sample company
  // AND a live organisation lands in the sample company, whose overview shows the note pointing to the live one.
  // v1/self-serve: a person who created their own organisation by self sign-up lands in IT (never the sample company
  // first), on Get started until it has its first entity.
  const jar = await cookies();
  if (!jar.get(ORG_COOKIE)?.value) {
    const s = await currentSession(await headers());
    const own = s ? await ownSelfServeLanding(s.principal) : null;
    if (own) {
      jar.set(ORG_COOKIE, own.slug, { path: "/", httpOnly: true, sameSite: "strict", maxAge: ORG_COOKIE_MAX_AGE, secure: orgCookieSecure() });
      redirect(own.getStarted ? "/control/merchant/getting-started" : "/control/merchant");
    }
    const slug = s ? landingOrg(await myOrgs(s.principal)) : null;
    if (slug) {
      jar.set(ORG_COOKIE, slug, { path: "/", httpOnly: true, sameSite: "strict", maxAge: ORG_COOKIE_MAX_AGE, secure: orgCookieSecure() });
      redirect("/control/merchant");
    }
  }
  let k: Awaited<ReturnType<typeof orgKind>>;
  try {
    k = await orgKind(await pageContext());
  } catch (e) {
    if (isNotFound(e)) redirect("/control");
    throw e;
  }
  if (k.kind === "merchant" && (k.hasProvider || k.live || k.sampleCompany)) redirect("/control/merchant");
  if (k.kind === "provider") redirect("/control/merchant/provider");
  redirect("/control");
}
