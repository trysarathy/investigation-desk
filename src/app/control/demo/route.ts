import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { DEMO_COOKIE } from "@/lib/clearline/public-demo";
import { currentSession } from "@/server/auth";
import { orgCookieSecure } from "@/server/org-cookie";
import { DEMO_SECONDS, newDemoCookie, openDemo } from "@/server/public-demo";

export const dynamic = "force-dynamic";

/**
 * v4 P1: "Explore the demo workspace". Public: opens the sample company read only (src/server/public-demo.ts). It takes
 * no input. Someone already signed in keeps their own session. SameSite=Lax, so the link also works from an e-mail.
 */
export async function GET() {
  if (await currentSession(await headers())) redirect("/control/home");
  if (!(await openDemo())) redirect("/control/sign-in?demo=preparing");
  const jar = await cookies();
  // an expired sign-in's cookies would otherwise keep winning over the demo's
  for (const c of ["clearline.session_token", "__Secure-clearline.session_token"]) if (jar.has(c)) jar.set(c, "", { path: "/", maxAge: 0, httpOnly: true, secure: orgCookieSecure() });
  jar.set(DEMO_COOKIE, newDemoCookie(), { path: "/", httpOnly: true, sameSite: "lax", maxAge: DEMO_SECONDS, secure: orgCookieSecure() });
  redirect("/control/merchant/overview");
}
