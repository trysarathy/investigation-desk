import { test, expect } from "@playwright/test";

/*
 * Step 11: the public replay demo (§10 screen 11). No login, a banner on every step, five steps along the clear line
 * in order, Next walks them, Start over resets, no horizontal scroll (runs in the desktop 1440 and iPhone 13 projects).
 */
const BANNER = "Synthetic month: fictional transfers, invoices and company. Not a customer.";
const STEPS = ["connect", "match", "exception", "fix", "certificate"];

test("the replay tour walks connect → match → exception → fix → certificate and resets", async ({ page }) => {
  await page.goto("/clearline/replay");
  for (let i = 0; i < STEPS.length; i++) {
    await expect(page.getByTestId("replay-banner")).toHaveText(BANNER);
    await expect(page.locator("[data-step]")).toHaveAttribute("data-step", STEPS[i]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    if (i < STEPS.length - 1) await page.getByRole("link", { name: /^Next:/ }).click();
  }
  await expect(page.getByTestId("replay-certificate")).toHaveText(/Month (not )?closed/);
  await page.getByRole("link", { name: "Start over" }).click();
  await expect(page.locator("[data-step]")).toHaveAttribute("data-step", "connect");
});

test("the fix step shows a balanced preview and says the tour changes nothing", async ({ page }) => {
  await page.goto("/clearline/replay?step=4");
  await expect(page.getByTestId("suggested-fix")).toBeVisible();
  await expect(page.getByText("This tour changes nothing.", { exact: false })).toBeVisible();
});
