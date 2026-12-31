import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn } from "./helpers";

/* v4 M3b (mockup 05-exceptions-dark, "View: My queue"): built-in views, and one saved in this browser. Fictional data only. */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Exceptions: built-in views, save one, open it, remove it", async ({ page }, info) => {
  const width = info.project.name === "mobile" ? 390 : 1440, where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/exceptions?owner=none&sla=over");
  await settled(page);
  const menu = page.getByTestId("saved-views"), button = menu.locator("summary");
  await expect(button).toHaveText("View: Custom");
  await button.click();
  await menu.getByLabel("Save these filters as").fill("Late, no owner");
  // retried: a submit before the page is interactive would be a plain page load
  await expect(async () => { await menu.getByRole("button", { name: "Save view" }).click(); await expect(button).toHaveText("View: Late, no owner", { timeout: 1_000 }); }).toPass();
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colour transitions done, so axe reads the final colours
    // axe reads the page from its top: saving the view scrolls the page, and how far depends on the fonts, so the
    // sticky top bar could half-cover the title row's Refresh button in one environment and not another (target-size)
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectNoAxeViolations(page, where(`saved views, ${theme}`));
    if (dir) await page.screenshot({ path: `${dir}/${width}-views-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await expectNoOverflow(page, where("saved views"));

  await menu.getByRole("link", { name: "My queue" }).click();
  await expect(page).toHaveURL(/exceptions\?owner=mine$/);
  await expect(button).toHaveText("View: My queue");
  await button.click();
  await menu.getByRole("link", { name: "Late, no owner" }).click(); // it survived the page load
  await expect(page).toHaveURL(/owner=none&sla=over$/);
  await expect(button).toHaveText("View: Late, no owner");
  await button.click();
  await menu.getByRole("button", { name: "Remove view Late, no owner" }).click();
  await expect(button).toHaveText("View: Custom");
});
