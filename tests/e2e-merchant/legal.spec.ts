import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, signIn, signOut } from "./helpers";
import { POLICY_VERSION } from "../../src/lib/clearline/legal";

/*
 * v1/self-serve part 4: the public Terms of Use and Privacy Policy drafts, signed out, on the real server (pilot gate,
 * CSP, Control theme), and the footer links: present on the sign-in page and in the signed-in shell only when the server
 * runs with CLEARLINE_SELF_SIGNUP=1 (run the suite with it set to check that side), absent otherwise.
 */
const SELF_SIGNUP = process.env.CLEARLINE_SELF_SIGNUP === "1";

const THEME_COOKIE = process.env.CLEARLINE_THEME_COOKIE ?? "clearline_theme";

for (const [path, title] of [["/terms", "Terms of Use"], ["/privacy", "Privacy Policy"]] as const) for (const theme of ["light", "dark"] as const) {
  test(`${path} (${theme}): public, marked draft, shows the policy version, no overflow, no axe violation`, async ({ page, baseURL }) => {
    await page.context().clearCookies();
    await page.context().addCookies([{ name: THEME_COOKIE, value: theme, domain: new URL(baseURL!).hostname, path: "/" }]);
    const r = await page.goto(path);
    expect(r?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page).toHaveTitle(new RegExp(`^${title} \\(Draft, pending legal review\\)`));
    await expect(page.getByTestId("legal-draft-notice")).toContainText("Draft, pending legal review.");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.getByTestId("policy-version")).toHaveText(POLICY_VERSION);
    expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "light")).toBe(theme);
    await expectNoOverflow(page, path);
    await expectNoAxeViolations(page, `${theme} ${path}`);
  });
}

test(`footer links to the drafts ${SELF_SIGNUP ? "present" : "absent"} (CLEARLINE_SELF_SIGNUP ${SELF_SIGNUP ? "=1" : "unset"})`, async ({ page }, info) => {
  await page.context().clearCookies();
  await page.goto("/control/sign-in");
  const links = page.getByRole("navigation", { name: "Legal" });
  if (!SELF_SIGNUP) {
    await expect(page.getByTestId("legal-footer")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Terms|Privacy/ })).toHaveCount(0);
  } else {
    await expect(links.getByRole("link", { name: "Terms (draft)" })).toHaveAttribute("href", "/terms");
    await expect(links.getByRole("link", { name: "Privacy (draft)" })).toHaveAttribute("href", "/privacy");
  }
  await signIn(page, "finance@straits-demo.example", info);
  await expect(page.getByTestId("legal-footer")).toHaveCount(SELF_SIGNUP ? 1 : 0);
  if (SELF_SIGNUP) {
    await links.getByRole("link", { name: "Privacy (draft)" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy Policy");
    await page.goBack();
  }
  await signOut(page);
});
