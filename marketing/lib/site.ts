/**
 * Single source for every outbound link and contact detail on the website.
 * Every link into the app comes from APP_LINKS; tests fail if an app or demo host is hard-coded elsewhere.
 * (The v2 sandbox demo links were removed with the v2 pages, 22 Dec 2026.)
 */
/**
 * The Clearline app (website v3). Every link from the site into the app comes from APP_LINKS.
 * Paths are the app's real routes on branch v1/integrated (src/app/control): sign-in, self sign-up
 * (sign-in/create-account, exists while CLEARLINE_SELF_SIGNUP=1) and the public read-only demo (P1, #420).
 */
export const APP_URL = "https://app.clearlineconnect.org";
export const APP_LINKS = {
  signIn: APP_URL + "/control/sign-in",
  signUp: APP_URL + "/control/sign-in/create-account",
  demo: APP_URL + "/control/demo",
  /** Read-only /v1 API (scoped keys) and its public OpenAPI 3.1 description (src/app/api/control/v1). */
  apiBase: APP_URL + "/api/control/v1",
  openapi: APP_URL + "/api/control/v1/openapi.json",
} as const;

const envSite = process.env.NEXT_PUBLIC_SITE_URL;
/** Canonical site origin for metadata, sitemap and robots. */
export const SITE_URL: string = (envSite && envSite.startsWith("https://") ? envSite : "https://clearline-marketing.vercel.app").replace(/\/+$/, "");

/** Founder's verified contact email (supplied by the founder). */
export const EMAIL = "aashmiin.k.2025@accountancy.smu.edu.sg";
export const LINKEDIN = "https://www.linkedin.com/in/aashmiin-kaur-479665391";
const envBooking = process.env.NEXT_PUBLIC_BOOKING_URL;
/** Booking link is pending until the founder supplies one. */
export const BOOKING_URL: string | undefined = envBooking && envBooking.startsWith("https://") ? envBooking : undefined;

/**
 * The contact form renders only when a real Formspree ID is configured; otherwise email only, no fake success.
 * Lives here, not in the "use client" ContactForm, so server pages (privacy) read the real boolean.
 */
export const FORMSPREE_ID = process.env.NEXT_PUBLIC_FORMSPREE_ID;
export const FORM_ENABLED = !!FORMSPREE_ID && FORMSPREE_ID !== "FORM_ID" && /^[a-zA-Z0-9]+$/.test(FORMSPREE_ID);

export const mailto = (subject: string) => "mailto:" + EMAIL + "?subject=" + encodeURIComponent(subject);

/** Every internal route, used by nav, sitemap and tests. */
export const ROUTES = [
  { path: "/", label: "Home" },
  { path: "/developers", label: "Developers" },
  { path: "/security", label: "Security" },
  { path: "/about", label: "About" },
  { path: "/contact", label: "Contact" },
  { path: "/privacy", label: "Privacy" },
] as const;

/** v2 pages retired in website v3 (22 Dec 2026): each still builds, sends the visitor on and is not indexed or in the sitemap. */
export const RETIRED = {
  "/platform": "/#product",
  "/connect": "/#how",
  "/control": "/#product",
  "/use-cases": "/#resolve",
  "/onchain": "/#how",
  "/trial": "/#early-access",
  "/replay": "/#early-access",
} as const;
