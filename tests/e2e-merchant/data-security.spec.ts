import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn } from "./helpers";

/*
 * v4 brief §9 (B247): "How Clearline handles your data", reached from Settings by a member who is not an Admin.
 * Read-only design, the data held, encryption as this server is configured, the honest SOC 2 position; axe and
 * overflow in both themes. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots. Fictional data only.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("How Clearline handles your data: from Settings, read-only, honest about SOC 2", async ({ page }, info) => {
  test.setTimeout(120_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Settings");
  await page.getByTestId("settings-org").getByRole("link", { name: "How Clearline handles your data" }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/data-security$/);
  await settled(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How Clearline handles your data");
  await expect(page.getByTestId("data-read-only")).toContainText("never holds private keys");
  await expect(page.getByTestId("data-handled")).toContainText("Wallet addresses and their labels");
  await expect(page.getByTestId("data-encryption")).toContainText("Posting to Xero");
  await expect(page.getByTestId("data-sign-in")).toContainText("Email and password: On.");
  await expect(page.getByTestId("data-sign-in")).toContainText("Single sign-on (SAML or OIDC): Not built yet.");
  await expect(page.getByTestId("data-soc2")).toContainText("has not been audited and has no SOC 2 report");
  await expect(page.getByTestId("data-own-security").getByRole("link", { name: "Security" })).toHaveAttribute("href", "/control/security");
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `data-security ${theme} ${size}`);
    await expectNoOverflow(page, `data-security ${theme} ${size}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-data-security-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
});
