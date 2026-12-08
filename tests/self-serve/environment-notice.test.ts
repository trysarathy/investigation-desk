/**
 * Production (a live pilot: CLEARLINE_PILOT_BANNER set, as on app.clearlineconnect.org) never says it is staging or that
 * its data is fictional, on any signed-out page: not in the banner, not in the page text, not in the page description.
 * A staging, demo or sample deployment (no pilot banner) keeps the staging banner and the sign-in line.
 * Each page is rendered for real, inside the Control root layout, with every sign-in and sign-up way switched on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/server/auth", () => ({ currentPrincipal: async () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("notFound"); },
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/control/sign-in",
}));

import ControlRootLayout, { generateMetadata } from "@/app/control/layout";
import SignInPage from "@/app/control/sign-in/page";
import CreateAccountPage from "@/app/control/sign-in/create-account/page";
import ForgotPage from "@/app/control/sign-in/forgot/page";
import ResetPage from "@/app/control/sign-in/reset/page";
import TwoFactorPage from "@/app/control/sign-in/two-factor/page";
import VerifyEmailPage from "@/app/control/sign-in/verify-email/page";
import ContinuePage from "@/app/control/sign-in/continue/page";
import InvitePage from "@/app/control/invite/page";
import TermsPage from "@/app/(legal)/terms/page";
import PrivacyPage from "@/app/(legal)/privacy/page";
import { FICTIONAL_DEPLOYMENT_NOTE, STAGING_LABEL } from "@/server/environment-notice";

const PILOT = "Pilot — anonymised or sample files only until your data agreement is signed.";
const EVERY_WAY_ON = {
  CLEARLINE_CONTROL_PILOT: "1",
  CLEARLINE_SELF_SIGNUP: "1",
  CLEARLINE_EMAIL_SENDER: "outbox",
  DATABASE_PROVISIONING_URL: "postgres://unused@127.0.0.1:1/unused",
  CLEARLINE_GOOGLE_CLIENT_ID: "test-client-id",
  CLEARLINE_GOOGLE_CLIENT_SECRET: "test-client-secret",
};
const KEYS = [...Object.keys(EVERY_WAY_ON), "CLEARLINE_PILOT_BANNER"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => { saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])); Object.assign(process.env, EVERY_WAY_ON); });
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const params = { searchParams: Promise.resolve({}) };
type Page = (p: typeof params) => ReactElement | Promise<ReactElement>;
const PAGES: [string, Page][] = [
  ["/control/sign-in", SignInPage as Page],
  ["/control/sign-in/create-account", CreateAccountPage as Page],
  ["/control/sign-in/forgot", ForgotPage as Page],
  ["/control/sign-in/reset", ResetPage as Page],
  ["/control/sign-in/two-factor", TwoFactorPage as Page],
  ["/control/sign-in/verify-email", VerifyEmailPage as Page],
  ["/control/sign-in/continue", ContinuePage as Page],
  ["/control/invite", InvitePage as Page],
  ["/terms", TermsPage as Page],
  ["/privacy", PrivacyPage as Page],
];

const render = async (page: Page) => renderToStaticMarkup(h(ControlRootLayout, null, await page(params)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
// Any wording that calls the deployment staging, or its organisations, people or payments fictional.
const STAGING_CLAIMS = [/private staging/i, /fictional data \(no real payments\)/i, /every organisation, person and payment here is fictional/i, /no real payments/i];

describe("production (a live pilot): no staging or fictional-deployment wording on any signed-out page", () => {
  beforeEach(() => { process.env.CLEARLINE_PILOT_BANNER = PILOT; });

  for (const [path, page] of PAGES) {
    it(`${path}: only the pilot banner`, async () => {
      const html = await render(page);
      const t = text(html);
      expect(html).toContain(`data-testid="staging-label">${PILOT}</p>`);
      for (const claim of STAGING_CLAIMS) expect(t).not.toMatch(claim);
      expect(html).not.toContain('data-testid="fictional-notice"');
    });
  }

  it("the page description of every Control page", () => {
    const d = String(generateMetadata().description);
    for (const claim of STAGING_CLAIMS) expect(d).not.toMatch(claim);
    expect(d).not.toMatch(/fictional/i);
  });
});

describe("staging, demo and sample deployments (no pilot banner) keep saying so", () => {
  beforeEach(() => { delete process.env.CLEARLINE_PILOT_BANNER; });

  it("the staging banner on every signed-out page, and the sign-in line", async () => {
    for (const [, page] of PAGES) expect(await render(page)).toContain(`data-testid="staging-label">${STAGING_LABEL}</p>`);
    const signIn = text(await render(SignInPage as Page));
    expect(signIn).toContain(FICTIONAL_DEPLOYMENT_NOTE);
    expect(String(generateMetadata().description)).toMatch(/private staging/i);
  });

  it("a blank pilot banner counts as none", async () => {
    process.env.CLEARLINE_PILOT_BANNER = "   ";
    expect(text(await render(SignInPage as Page))).toContain(FICTIONAL_DEPLOYMENT_NOTE);
  });
});
