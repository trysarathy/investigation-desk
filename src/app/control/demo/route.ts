import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { DEMO_COOKIE, DEMO_PATH } from "@/lib/clearline/public-demo";
import { currentSession } from "@/server/auth";
import { orgCookieSecure } from "@/server/org-cookie";
import { clientIp } from "@/server/client-ip";
import { take } from "@/server/rate-limit";
import { DEMO_SECONDS, newDemoCookie, openDemo } from "@/server/public-demo";

export const dynamic = "force-dynamic";

/** Moves on by a navigation from our own page, so the browser sends its SameSite=Strict cookies (as the ledger callback does). */
const HOP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="0;url=${DEMO_PATH}"><title>Opening the demo workspace</title></head><body><p><a href="${DEMO_PATH}">Open the demo workspace</a></p></body></html>`;

/**
 * v4 P1: "Explore the demo workspace". Public: opens the sample company read only (src/server/public-demo.ts). It takes
 * no input. Someone already signed in keeps their own session: a link from another site (an e-mail) arrives without the
 * sign-in cookie, so that request sets nothing and only hops to the same address from our own page, where it is sent.
 */
export async function GET() {
  const h = await headers();
  if (h.get("sec-fetch-site") === "cross-site") return new Response(HOP, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  if (await currentSession(h)) redirect("/control/home");
  if (!(await take("public_demo_open_ip", clientIp(h)))) redirect("/control/sign-in?demo=busy");
  if (!(await openDemo())) redirect("/control/sign-in?demo=preparing");
  const jar = await cookies();
  // an expired sign-in's cookies would otherwise keep winning over the demo's
  for (const c of ["clearline.session_token", "__Secure-clearline.session_token"]) if (jar.has(c)) jar.set(c, "", { path: "/", maxAge: 0, httpOnly: true, secure: orgCookieSecure() });
  jar.set(DEMO_COOKIE, newDemoCookie(), { path: "/", httpOnly: true, sameSite: "strict", maxAge: DEMO_SECONDS, secure: orgCookieSecure() });
  redirect("/control/merchant/overview");
}
