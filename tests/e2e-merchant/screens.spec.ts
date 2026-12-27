import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, settled, signIn, signOut } from "./helpers";
import { MERCHANT_E2E } from "./env";
import { MERCHANT_PAGES, reconciledDemo } from "./setup";
import { twoOrgPerson } from "./org-switch-setup";
import { ownerQuery } from "./db";
import { readOutbox } from "../support/email-outbox";

/*
 * design-fluid quality gate (runs only with CLEARLINE_SCREENS=1): every merchant workspace screen, in the light and the
 * dark theme, at 1280 px and 390 px wide. Each one has no horizontal scroll and no axe violation (WCAG 2.2 AA incl.
 * colour contrast computed by axe from the rendered colours). A screenshot of each is saved to
 * CLEARLINE_SCREENS_DIR (default docs/design/screenshots). Fictional seed data only.
 */
const THEME_COOKIE = process.env.CLEARLINE_THEME_COOKIE ?? "clearline_theme";
const OUT = path.resolve(process.env.CLEARLINE_SCREENS_DIR ?? "docs/design/screenshots");
const WIDTHS = [1280, 390] as const;
const FINANCE_PAGES = [...new Set([
  "/control/merchant/overview", ...MERCHANT_PAGES, "/control/merchant/uploads", "/control/merchant/getting-started",
  "/control/merchant/ledger", "/control/merchant/posting-rules", "/control/merchant/notifications", "/control/merchant/data-security", "/control/security",
])];
// v1/ledger-grade part 6: the trade finance screens, when the suite runs with CLEARLINE_TRADE_FINANCE=1 (the examiner's
// decision flow is the planted case seen by an Approver)
const TRADE = process.env.CLEARLINE_TRADE_FINANCE === "1";
if (TRADE) FINANCE_PAGES.push("/control/merchant/trade", "/control/merchant/trade/WW-2026-0471", "/control/merchant/trade/WW-2026-0471-C");
const EXAMINER_PAGES = TRADE ? ["/control/merchant/trade/WW-2026-0471"] : [];
const ADMIN_PAGES = ["/control/merchant/admin", "/control/merchant/setup", "/control/merchant/access-review", "/control/merchant/settings"];
// v1/self-serve part 4: with CLEARLINE_SELF_SIGNUP=1 (the footer links show on every screen) the public Terms and
// Privacy drafts are checked too. The pages are always served; the flag keeps the default design gate unchanged.
const PUBLIC_PAGES = ["/control/sign-in", "/control/verify", ...(process.env.CLEARLINE_SELF_SIGNUP === "1" ? ["/terms", "/privacy"] : [])];
// v1/email-access part B (CLEARLINE_SAMPLE_COMPANY=1): the platform console's sample company section (before and after
// the operator builds one through it), and the sample company's own screens (its Admin is the operator)
const SAMPLE = process.env.CLEARLINE_SAMPLE_COMPANY === "1";
const SAMPLE_PAGES = ["/control/merchant/overview", "/control/merchant", "/control/merchant/exceptions", "/control/merchant/trade", "/control/merchant/trade/WW-2026-0471"];

// v1/self-serve part A (CLEARLINE_SELF_SIGNUP=1): the sign-up page, and a new self-serve organisation's Get started and
// Security pages during its 24-hour two-factor grace period (the banner and the passkey-first set-up)
const SELF_SIGNUP = process.env.CLEARLINE_SELF_SIGNUP === "1";
if (SELF_SIGNUP) PUBLIC_PAGES.push("/control/sign-in/create-account");

/** Signs a new fictional company up through the real endpoints (code from the local outbox); the context is then signed in. */
async function selfServeOwner(page: Page, theme: string) {
  const email = `screens-${theme}@self-serve-screens.example`;
  const headers = { origin: MERCHANT_E2E.origin, "content-type": "application/json" };
  const start = await page.request.post("/api/auth/clearline/create-account/start", { headers, data: { method: "code", email, name: `Screens ${theme} (fictional)`, company: `Self-serve screens ${theme} (fictional)`, country: "SG", timezone: "Asia/Singapore", currency: "SGD", terms: true } });
  expect(start.status(), await start.text()).toBe(200);
  const m = (await readOutbox(MERCHANT_E2E.ownerUrl, email)).filter((x) => x.kind === "sign_up_code").at(-1);
  const verify = await page.request.post("/api/auth/clearline/create-account/verify", { headers, data: { code: /code is ([0-9]{6})\./.exec(m!.text)![1] } });
  expect(verify.status(), await verify.text()).toBe(200);
}

// v1/self-serve part B (CLEARLINE_SELF_SERVE_SCREENS=1): the demo merchant made a SELF-SERVE workspace for the check only
// (its Settings meters, the inactivity and suspended notices) and the platform console's Sign-ups section; the
// self_serve_orgs row is removed again afterwards
const SELF_SERVE = process.env.CLEARLINE_SELF_SERVE_SCREENS === "1";

const slug = (p: string) => p.replace(/^\/control\/?/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "control";

async function check(page: Page, theme: string, p: string, failures: string[], as = "") {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    const r = await page.goto(p);
    if (!r || r.status() >= 400) { failures.push(`${theme} ${w} ${p}: HTTP ${r?.status()}`); continue; }
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "light"), `${p} theme`).toBe(theme);
    const o = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    if (o.scroll > o.client) failures.push(`${theme} ${w} ${p}: horizontal scroll ${o.scroll} > ${o.client}`);
    try { await expectNoAxeViolations(page, `${theme} ${w} ${p}`); } catch (e) { failures.push(`${theme} ${w} ${p}: ${(e as Error).message.split("\n").slice(0, 6).join(" | ")}`); }
    await page.screenshot({ path: path.join(OUT, `${theme}-${w}-${slug(p)}${as ? `-${as}` : ""}.jpg`), fullPage: false, type: "jpeg", quality: 70 });
  }
}

/** The operator (the fictional Admin, made a platform operator) creates the sample company from the console once, then each theme checks its screens. */
async function sampleCompany(page: Page, theme: string, failures: string[]) {
  await ownerQuery("insert into platform_operators (user_id) select id from users where email = 'admin@straits-demo.example' on conflict do nothing");
  if (theme === "light") {
    await check(page, theme, "/control/platform", failures, "empty");
    await page.getByRole("button", { name: "Create sample company" }).click();
    await expect(page.getByTestId("sample-company-progress")).toContainText(/Day \d+ of \d+|Setting up/, { timeout: 60_000 });
    await expect(page.getByTestId("sample-company-row")).toContainText("Ready", { timeout: 600_000 });
  }
  await check(page, theme, "/control/platform", failures);
  const [org] = await ownerQuery<{ slug: string }>("select o.slug from sample_companies s join organizations o on o.id = s.org_id where s.retired_at is null");
  const origin = new URL(MERCHANT_E2E.origin);
  await page.context().addCookies([{ name: "clearline_org", value: org.slug, domain: origin.hostname, path: "/" }]);
  for (const p of SAMPLE_PAGES) {
    await check(page, theme, p, failures, "sample");
    await expect(page.getByRole("complementary", { name: "Data notice" }).getByTestId("data-label")).toHaveText("Sample · fictional data");
  }
  await page.context().clearCookies({ name: "clearline_org" });
}

/** The Admin's organisation as a self-serve workspace: warned (the visit keeps it), then suspended; then the operator's Sign-ups section. */
async function selfServe(page: Page, theme: string, failures: string[]) {
  await ownerQuery("insert into platform_operators (user_id) select id from users where email = 'admin@straits-demo.example' on conflict do nothing");
  await ownerQuery(`insert into self_serve_orgs (org_id, owner_user_id, country, base_currency, last_active_at, inactivity_warned_at)
    select o.id, u.id, 'SG', 'SGD', now() - interval '31 days', now() from organizations o, users u where o.slug = 'straits-demo-sg' and u.email = 'admin@straits-demo.example'`);
  // the Admin also belongs to the sample company (when it was built): select the demo merchant explicitly
  const origin = new URL(MERCHANT_E2E.origin);
  await page.context().addCookies([{ name: "clearline_org", value: "straits-demo-sg", domain: origin.hostname, path: "/" }]);
  try {
    await check(page, theme, "/control/merchant/settings", failures, "self-serve");
    await expect(page.getByTestId("usage-meters")).toBeVisible();
    await ownerQuery("update self_serve_orgs set suspended_at = now(), inactivity_warned_at = now() where org_id = (select id from organizations where slug = 'straits-demo-sg')");
    await check(page, theme, "/control/merchant/settings", failures, "self-serve-suspended");
    await expect(page.getByTestId("workspace-suspended")).toBeVisible();
    await check(page, theme, "/control/platform", failures, "signups");
    await expect(page.getByTestId("signups-table")).toBeVisible();
    for (const w of [1280, 390]) {
      await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
      await page.goto("/control/platform");
      await page.getByTestId("signup-manage").first().locator("summary").click();
      await settled(page);
      try { await expectNoAxeViolations(page, `${theme} ${w} signups open`); } catch (e) { failures.push(`${theme} ${w} signups open: ${(e as Error).message.split("\n").slice(0, 6).join(" | ")}`); }
      const o = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      if (o.scroll > o.client) failures.push(`${theme} ${w} signups open: horizontal scroll ${o.scroll} > ${o.client}`);
    }
  } finally {
    await page.context().clearCookies({ name: "clearline_org" });
    await ownerQuery("delete from self_serve_activity_days where org_id = (select id from organizations where slug = 'straits-demo-sg')");
    await ownerQuery("delete from self_serve_orgs where org_id = (select id from organizations where slug = 'straits-demo-sg')");
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`every screen, ${theme} theme, 1280 and 390 px: no horizontal scroll, no axe violation`, async ({ page }, info) => {
    test.skip(process.env.CLEARLINE_SCREENS !== "1" || info.project.name !== "desktop", "design gate: CLEARLINE_SCREENS=1, run once");
    test.setTimeout(1_800_000);
    mkdirSync(OUT, { recursive: true });
    const origin = new URL(MERCHANT_E2E.origin);
    await page.context().addCookies([{ name: THEME_COOKIE, value: theme, domain: origin.hostname, path: "/" }]);
    const failures: string[] = [];
    if (theme === "light") await reconciledDemo(page, info);
    for (const p of PUBLIC_PAGES) await check(page, theme, p, failures);
    await signIn(page, "finance@straits-demo.example", info);
    for (const p of FINANCE_PAGES) await check(page, theme, p, failures);
    await signOut(page);
    if (EXAMINER_PAGES.length) {
      await signIn(page, "approver@straits-demo.example", info);
      for (const p of EXAMINER_PAGES) await check(page, theme, p, failures, "examiner");
      await signOut(page);
    }
    await signIn(page, "admin@straits-demo.example", info);
    for (const p of ADMIN_PAGES) await check(page, theme, p, failures);
    if (SAMPLE) await sampleCompany(page, theme, failures);
    if (SELF_SERVE) await selfServe(page, theme, failures);
    await signOut(page);
    // v1/email-access part C: the header's organisation switcher and the sample company's landing note
    await twoOrgPerson("screens-two-orgs@org-switch.example");
    await page.context().clearCookies({ name: "clearline_org" });
    await signIn(page, "screens-two-orgs@org-switch.example", info);
    await check(page, theme, "/control/merchant", failures, "sample-company-switcher");
    await signOut(page);
    if (SELF_SIGNUP) {
      await page.context().clearCookies({ name: "clearline_org" });
      await selfServeOwner(page, theme);
      await check(page, theme, "/control/merchant/getting-started", failures, "self-serve-grace");
      await check(page, theme, "/control/security", failures, "self-serve-grace");
      await page.goto("/control/merchant/getting-started");
      await signOut(page);
    }
    info.attachments.push({ name: `failures-${theme}`, contentType: "text/plain", body: Buffer.from(failures.join("\n") || "none") });
    expect(failures, failures.join("\n")).toEqual([]);
  });
}
