import "server-only";
import { ORG_COOKIE } from "./control-http";

/**
 * v1/email-access part C: the `clearline_org` selection cookie, as /api/control/org sets it (Path=/, HttpOnly,
 * SameSite=Strict, 30 days, Secure on an https origin). Only a SELECTION: every request resolves it against the
 * person's own active memberships again (resolveTenant), so a stale or foreign slug is a 404, never access.
 */
export const ORG_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
export const orgCookieSecure = () => (process.env.CLEARLINE_ORIGIN ?? "").startsWith("https://");
export const orgSelectionCookie = (slug: string) =>
  `${ORG_COOKIE}=${encodeURIComponent(slug)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ORG_COOKIE_MAX_AGE}${orgCookieSecure() ? "; Secure" : ""}`;
