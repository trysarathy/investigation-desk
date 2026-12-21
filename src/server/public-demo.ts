import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DEMO_COOKIE, DEMO_VISITOR_ID } from "@/lib/clearline/public-demo";
import { provisioningConfigured, withProvisioning } from "./db/provisioning";
import { membershipsFor, type Principal, type TenantContext } from "./tenant";

/**
 * v4 P1: the public demo. A visitor with no account reads the current sample company. Five independent limits:
 *   1. The cookie is not a sign-in: it is signed for this one purpose, holds no identity, and only pageContext and
 *      tenantFrom (GET and HEAD) look at it. The Security page, the platform console and the sign-in see no session.
 *   2. The organisation never comes from the request: demoContext accepts only a sample company, as a Viewer.
 *   3. The database gives the visitor's account membership of that company only (prov_public_demo_open, drizzle/0122).
 *   4. Every transaction of that account is READ ONLY (withTenant).
 *   5. Real people in the sample company are hidden from it by row-level security (drizzle/0122).
 */
export const DEMO_SECONDS = 2 * 60 * 60;
const VISITOR: Principal = Object.freeze({ userId: DEMO_VISITOR_ID, name: "Demo visitor", email: "no account" });

/** On wherever Control runs with the provisioning login; CLEARLINE_PUBLIC_DEMO=0 switches it off. */
export const publicDemoOn = (env: Readonly<Record<string, string | undefined>> = process.env) => env.CLEARLINE_PUBLIC_DEMO !== "0" && provisioningConfigured();

const mac = (body: string) => {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET (≥ 32 chars) is required");
  return createHmac("sha256", secret).update(`clearline-public-demo:v1:${body}`).digest("base64url");
};

export function newDemoCookie(now = Date.now()): string {
  const body = `${randomBytes(16).toString("hex")}.${Math.floor(now / 1000) + DEMO_SECONDS}`;
  return `${body}.${mac(body)}`;
}

/** The demo session a cookie value proves, or null (forged, changed or expired). */
export function readDemoCookie(value: string | undefined, now = Date.now()): { id: string } | null {
  const m = /^([0-9a-f]{32})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!m) return null;
  const want = Buffer.from(mac(`${m[1]}.${m[2]}`)), got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got) || Number(m[2]) * 1000 <= now) return null;
  return { id: m[1] };
}

/** The request's demo session. A request that carries any sign-in cookie is never a demo one, even if that has expired. */
export function demoSessionOf(h: Headers): { id: string } | null {
  if (!publicDemoOn()) return null;
  const jar = new Map((h.get("cookie") ?? "").split(";").map((c) => [c.slice(0, c.indexOf("=")).trim(), c.slice(c.indexOf("=") + 1).trim()]));
  if (jar.has("clearline.session_token") || jar.has("__Secure-clearline.session_token")) return null;
  return readDemoCookie(jar.get(DEMO_COOKIE));
}

/** Makes sure the visitor account is a Viewer of the current sample company. False when there is none yet. */
export async function openDemo(): Promise<boolean> {
  if (!publicDemoOn()) return false;
  return (await withProvisioning({}, (tx) => tx.call("prov_public_demo_open", []))).length > 0;
}

/** The visitor's context: the sample company, as a Viewer. Null when the account has no such membership (any more). */
export async function demoContext(): Promise<TenantContext | null> {
  const m = (await membershipsFor(VISITOR)).find((x) => x.dataMode === "sample_company" && x.role === "viewer" && !x.entityScoped);
  return m ? { ...VISITOR, orgId: m.orgId, orgSlug: m.slug, orgName: m.name, role: "viewer", entityScope: null } : null;
}
