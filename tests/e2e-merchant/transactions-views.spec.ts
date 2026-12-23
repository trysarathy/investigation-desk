import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn } from "./helpers";

/* v4 M3b (mockup 02-transactions-dark, "View: Default"): built-in views, and one saved in this browser (B136). Fictional data only. */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Transactions: built-in views, save one, open it, remove it", async ({ page }, info) => {
  const width = info.project.name === "mobile" ? 390 : 1440, where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/payments");
  await settled(page);
  const menu = page.getByTestId("saved-views"), button = menu.locator("summary");
  await expect(button).toHaveText("View: Default");
  await page.goto("/control/merchant/payments?token=USDC&page=1");
  await settled(page);
  await expect(button).toHaveText("View: Custom");
  await button.click();
  await menu.getByLabel("Save these filters as").fill("USDC only");
  // retried: a submit before the page is interactive would be a plain page load
  await expect(async () => { await menu.getByRole("button", { name: "Save view" }).click(); await expect(button).toHaveText("View: USDC only", { timeout: 1_000 }); }).toPass();
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`transaction views, ${theme}`));
    if (dir) await page.screenshot({ path: `${dir}/${width}-tx-views-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await expectNoOverflow(page, where("transaction views"));

  await menu.getByRole("link", { name: "Needs review" }).click();
  await expect(page).toHaveURL(/payments\?result=suggested_for_review$/);
  await expect(page.getByTestId("payment-tab-suggested_for_review")).toHaveAttribute("aria-current", "page");
  await expect(button).toHaveText("View: Needs review");
  await button.click();
  await menu.getByRole("link", { name: "USDC only" }).click(); // it survived the page load
  await expect(page).toHaveURL(/payments\?token=USDC$/);
  await expect(button).toHaveText("View: USDC only");
  await button.click();
  await menu.getByRole("button", { name: "Remove view USDC only" }).click();
  await expect(button).toHaveText("View: Custom");
});
