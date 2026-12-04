/**
 * v1/self-serve part 4: the public Terms of Use and Privacy Policy pages (drafts) and the footer links to them.
 * The pages are reachable on a Control (pilot) deployment without signing in and with or without CLEARLINE_SELF_SIGNUP;
 * the footer links show only with CLEARLINE_SELF_SIGNUP=1 (one switch: src/server/legal-links.ts).
 */
import { afterEach, describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { deploymentGate, isControlPage, LEGAL_PAGE_PATHS, middleware } from "@/middleware";
import { POLICY_VERSION, PRIVACY_PATH, TERMS_PATH } from "@/lib/clearline/legal";
import { legalLinksShown } from "@/server/legal-links";
import { LegalFooter } from "@/components/control/LegalFooter";
import TermsPage, { metadata as termsMeta } from "@/app/(legal)/terms/page";
import PrivacyPage, { metadata as privacyMeta } from "@/app/(legal)/privacy/page";

const KEYS = ["CLEARLINE_SELF_SIGNUP", "CLEARLINE_CONTROL_PILOT"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the pages", () => {
  for (const [name, Page, meta, path] of [["Terms of Use", TermsPage, termsMeta, TERMS_PATH], ["Privacy Policy", PrivacyPage, privacyMeta, PRIVACY_PATH]] as const) {
    it(`${name} (${path}): marked draft at the top and in the title, shows the policy version, no fake facts`, () => {
      const html = renderToStaticMarkup(h(Page));
      const t = text(html);
      expect(String(meta.title)).toContain("Draft, pending legal review");
      expect(meta.robots).toMatchObject({ index: false });
      // the draft notice comes before the heading
      expect(html.indexOf('data-testid="legal-draft-notice"')).toBeGreaterThan(-1);
      expect(html.indexOf('data-testid="legal-draft-notice"')).toBeLessThan(html.indexOf("<h1"));
      expect(t).toContain("Draft, pending legal review.");
      expect(html).toMatch(new RegExp(`data-testid="policy-version"[^>]*>${POLICY_VERSION}<`));
      expect(t).toContain(name);
      // placeholders, never invented entity details
      expect(t).toContain("[legal entity name: to be completed]");
      expect(t).not.toContain("[contact email: to be completed]");
      expect(html).toContain('<a href="mailto:aashmiin@gmail.com">aashmiin@gmail.com</a>');
      expect(t).not.toMatch(/\b(UEN|company number|registration no\.?)\s*[:#]?\s*\d/i);
      expect(t).not.toMatch(/@clearlineconnect\.org/);
      // no compliance claims citing a law
      expect(t).not.toMatch(/\b(GDPR|PDPA|PDPL|CCPA)\b/);
      expect(t).not.toMatch(/\bcomplian(t|ce)\b/i);
      // the pilot rule and deletion on request
      expect(t).toMatch(/only sample or anonymised data/);
      expect(t).toMatch(/30 days without a sign-in/);
      expect(t).toMatch(/45 days without a sign-in/);
    });
  }

  it("the Privacy Policy names only providers the repository uses, each with its condition", () => {
    const t = text(renderToStaticMarkup(h(PrivacyPage)));
    for (const p of ["Vercel", "Neon", "Resend", "Google", "Cloudflare Turnstile"]) expect(t).toContain(p);
    expect(t).toMatch(/Resend : delivers our emails .* only where email sending is switched on/);
    expect(t).toMatch(/Google : only if you choose “Sign in with Google”/);
    expect(t).toMatch(/Cloudflare Turnstile : only where the bot check on the sign-up page is switched on/);
    expect(t).toContain("Region: Singapore (AWS ap-southeast-1, through Neon).");
    expect(t).not.toContain("[database region: to be completed]");
    // AWS appears only as the region Neon runs the database in, never as a provider of its own
    const withoutRegion = t.replace("Region: Singapore (AWS ap-southeast-1, through Neon).", "");
    for (const p of ["AWS", "Amazon", "Sentry", "Stripe", "Mailchimp"]) expect(withoutRegion).not.toContain(p);
    for (const w of ["your name and email address", "organisation", "files and records you add", "audit", "passkeys", "authenticator"]) expect(t.toLowerCase()).toContain(w);
  });
});

describe("public: no sign-in, the Control deployment serves them", () => {
  const pilot = { CLEARLINE_CONTROL_PILOT: "1" };
  it("the pilot gate serves both paths (with the Control shell) with or without self sign-up", () => {
    expect([...LEGAL_PAGE_PATHS].sort()).toEqual([PRIVACY_PATH, TERMS_PATH].sort());
    for (const env of [pilot, { ...pilot, CLEARLINE_SELF_SIGNUP: "1" }]) {
      for (const p of LEGAL_PAGE_PATHS) expect(deploymentGate(p, null, env)).toEqual({ action: "next", consoleShell: true });
    }
    // lookalikes stay refused
    for (const p of ["/terms/x", "/termsx", "/privacy/", "/privacy.txt"]) expect(deploymentGate(p, null, pilot)).toEqual({ action: "not_found", noStore: true });
  });
  it("other deployments answer 404, as for the Control paths", () => {
    for (const env of [{}, { CLEARLINE_CUSTOMER_PREVIEW: "1" }, { CLEARLINE_FUNDING_ONLY: "1" }, { PREVIEW_USER: "u", PREVIEW_PASSWORD: "p" }]) {
      for (const p of LEGAL_PAGE_PATHS) expect(deploymentGate(p, null, env)).toEqual({ action: "not_found", noStore: true });
    }
  });
  it("no session cookie: no redirect to sign-in; the Control theme and the CSP apply", () => {
    process.env.CLEARLINE_CONTROL_PILOT = "1";
    for (const p of LEGAL_PAGE_PATHS) {
      expect(isControlPage(p)).toBe(false);
      const res = middleware(new NextRequest(`http://127.0.0.1:3000${p}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-request-x-clearline-control-theme")).toBe("1");
      expect(res.headers.get("x-middleware-request-x-clearline-mentor-demo-route")).toBe("1");
      expect(res.headers.get("content-security-policy")).toMatch(/script-src 'self' 'nonce-/);
    }
  });
});

describe("footer links: only with CLEARLINE_SELF_SIGNUP=1", () => {
  it("the one switch", () => {
    expect(legalLinksShown({})).toBe(false);
    expect(legalLinksShown({ CLEARLINE_SELF_SIGNUP: "0" })).toBe(false);
    expect(legalLinksShown({ CLEARLINE_SELF_SIGNUP: "true" })).toBe(false);
    expect(legalLinksShown({ CLEARLINE_SELF_SIGNUP: "1" })).toBe(true);
  });
  it("flag off: nothing is rendered; flag on: Terms (draft) and Privacy (draft)", () => {
    delete process.env.CLEARLINE_SELF_SIGNUP;
    expect(renderToStaticMarkup(h(LegalFooter))).toBe("");
    process.env.CLEARLINE_SELF_SIGNUP = "1";
    const html = renderToStaticMarkup(h(LegalFooter));
    expect(html).toContain(`<a href="${TERMS_PATH}">Terms (draft)</a>`);
    expect(html).toContain(`<a href="${PRIVACY_PATH}">Privacy (draft)</a>`);
    expect(html).toContain('aria-label="Legal"');
  });
});
